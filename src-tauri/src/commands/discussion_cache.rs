//! Keep each independently refreshed conversation endpoint separate from the
//! much larger diff. Its file name inherits the diff's credential-scoped hash.
use super::review_cache::{cache_path, write_snapshot};
use crate::clients::github;
use crate::creds::{self, StoredCredentials};
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::AppHandle;

static NEXT: AtomicU64 = AtomicU64::new(1);

pub struct DiscussionRead {
    pub credentials: StoredCredentials,
    path: Option<PathBuf>,
    sequence: u64,
}

impl DiscussionRead {
    pub async fn start(
        app: &AppHandle,
        owner: &str,
        repo: &str,
        number: u64,
        section: &'static str,
    ) -> AppResult<Self> {
        let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
        let credentials = tokio::task::spawn_blocking(creds::load_credentials)
            .await
            .map_err(|error| AppError::Other(error.to_string()))??
            .ok_or(AppError::NotSignedIn)?;
        let path = cache_path(app, &credentials, owner, repo, number)
            .ok()
            .map(|path| path.with_extension(section));
        Ok(Self {
            credentials,
            path,
            sequence,
        })
    }

    // Only successful, fully paginated responses reach this point. Cache I/O
    // failures must not hide an online response or replace it with stale data.
    pub async fn save<T: Serialize + Send + 'static>(self, value: T) -> AppResult<T> {
        tokio::task::spawn_blocking(move || {
            if let Some(path) = self.path {
                if let Err(error) = persist(&path, self.sequence, &value) {
                    tracing::warn!("could not save offline discussion: {error}");
                }
            }
            value
        })
        .await
        .map_err(|error| AppError::Other(error.to_string()))
    }
}

// The offline queue already holds the account credential. Never reopen the
// keyring for an individual PR. Keep successful sections if another fails.
pub(super) async fn refresh(
    state: &AppState,
    credentials: &StoredCredentials,
    diff: PathBuf,
    owner: &str,
    repo: &str,
    number: u64,
) {
    let token = &credentials.token;
    let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
    let (comments, threads, reviews, discussion) = tokio::join!(
        github::list_review_comments(state, token, owner, repo, number),
        super::actions::list_review_threads(state, token, owner, repo, number),
        github::list_reviews(state, token, owner, repo, number),
        github::list_issue_comments(state, token, owner, repo, number),
    );
    let _ = tokio::task::spawn_blocking(move || {
        fn save<T: Serialize>(diff: &Path, sequence: u64, section: &str, result: AppResult<T>) {
            if let Ok(data) = result {
                if let Err(error) = persist(&diff.with_extension(section), sequence, &data) {
                    tracing::warn!("could not save offline discussion: {error}");
                }
            }
        }
        save(&diff, sequence, "comments", comments);
        save(&diff, sequence, "threads", threads);
        save(&diff, sequence, "reviews", reviews);
        save(&diff, sequence, "discussion", discussion);
    })
    .await;
}

fn persist(path: &Path, sequence: u64, value: &impl Serialize) -> std::io::Result<()> {
    use std::collections::HashMap;
    use std::sync::{LazyLock, Mutex};
    // Refetches may finish out of order. Never let a late response undo an
    // edit or deletion already returned by a newer successful request.
    static SAVED: LazyLock<Mutex<HashMap<PathBuf, u64>>> = LazyLock::new(Default::default);
    let bytes = serde_json::to_vec(value)?;
    let mut saved = SAVED
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if saved.get(path).is_some_and(|last| *last > sequence) {
        return Ok(());
    }
    if fs::read(path).ok().as_deref() != Some(bytes.as_slice()) {
        write_snapshot(path, &bytes)?;
    }
    saved.insert(path.to_owned(), sequence);
    Ok(())
}

pub fn read(diff: &Path) -> Value {
    let mut discussion = serde_json::Map::new();
    for section in ["comments", "threads", "reviews", "discussion"] {
        if let Some(value @ Value::Array(_)) = fs::read(diff.with_extension(section))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        {
            discussion.insert(section.to_owned(), value);
        }
    }
    Value::Object(discussion)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn discussion_survives_reload_and_independent_refreshes() {
        let dir = tempfile::tempdir().unwrap();
        let diff = dir.path().join("account-pr.json");
        assert_eq!(read(&diff), json!({}));
        let comments = diff.with_extension("comments");
        persist(
            &comments,
            1,
            &json!([{"id": 1}, {"id": 2, "in_reply_to_id": 1}]),
        )
        .unwrap();
        persist(
            &diff.with_extension("threads"),
            2,
            &json!([{"is_resolved":true}]),
        )
        .unwrap();
        persist(
            &diff.with_extension("reviews"),
            3,
            &json!([{"body":"review"}]),
        )
        .unwrap();
        persist(
            &diff.with_extension("discussion"),
            4,
            &json!([{"body":"discussion"}]),
        )
        .unwrap();
        write_snapshot(&diff, b"{}").unwrap();
        assert_eq!(read(&diff)["comments"][1]["in_reply_to_id"], 1);
        assert_eq!(read(&diff)["threads"][0]["is_resolved"], true);
        assert_eq!(read(&diff)["reviews"][0]["body"], "review");
        assert_eq!(read(&diff)["discussion"][0]["body"], "discussion");
        assert_eq!(read(&dir.path().join("other-account.json")), json!({}));
        fs::write(diff.with_extension("threads"), b"broken").unwrap();
        assert!(read(&diff).get("threads").is_none());
        assert_eq!(read(&diff)["comments"][0]["id"], 1);
        persist(&comments, 6, &json!([])).unwrap();
        persist(&comments, 5, &json!([{"id": 1}])).unwrap();
        assert_eq!(read(&diff)["comments"], json!([]));
    }
}
