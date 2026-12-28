use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

use crate::clients::github::{self, PullDetail, PullFile};
use crate::creds::{self, StoredCredentials};
use crate::error::{AppError, AppResult};
use crate::github_instance::GitHubInstance;
use crate::state::AppState;

const MAX_REVIEW_BYTES: u64 = 100 * 1024 * 1024;

#[derive(Deserialize, Serialize)]
pub struct ReviewDiff {
    pull: PullDetail,
    files: Vec<PullFile>,
}

fn snapshot_path(
    directory: &Path,
    host: &str,
    token: &str,
    owner: &str,
    repo: &str,
    revision: impl ToString,
) -> PathBuf {
    let mut identity = Sha256::new();
    for part in [
        host.to_ascii_lowercase(),
        token.to_owned(),
        owner.to_ascii_lowercase(),
        repo.to_ascii_lowercase(),
        revision.to_string(),
    ] {
        identity.update((part.len() as u64).to_le_bytes());
        identity.update(part.as_bytes());
    }
    directory.join(format!("{:x}.json", identity.finalize()))
}

pub(super) fn write_snapshot(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if bytes.len() as u64 > MAX_REVIEW_BYTES {
        return Err(io::Error::other("review is larger than the offline cache"));
    }
    let directory = path.parent().expect("review cache directory");
    fs::create_dir_all(directory)?;
    let mut draft = tempfile::NamedTempFile::new_in(directory)?;
    draft.write_all(bytes)?;
    draft.as_file().sync_all()?;
    draft.persist(path)?;
    Ok(())
}

pub(super) fn cache_path(
    app: &AppHandle,
    credentials: &StoredCredentials,
    owner: &str,
    repo: &str,
    number: u64,
) -> AppResult<PathBuf> {
    let directory = app
        .path()
        .app_cache_dir()
        .map_err(|error| AppError::Other(format!("locate offline review cache: {error}")))?;
    Ok(snapshot_path(
        &directory.join("reviews"),
        &credentials.host,
        &credentials.token,
        owner,
        repo,
        number,
    ))
}

fn is_oid(value: &str) -> bool {
    value.len() == 40 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(super) fn blob_path(diff: &Path, sha: &str) -> Option<PathBuf> {
    is_oid(sha).then(|| diff.with_extension("files").join(sha))
}

fn include_missing_patches(path: &Path, mut diff: ReviewDiff) -> ReviewDiff {
    let base = &diff.pull.base.sha;
    let head = &diff.pull.head.sha;
    if is_oid(base) && is_oid(head) {
        for file in &mut diff.files {
            if file.patch.is_some() {
                continue;
            }
            if let Some(blob) = file.sha.as_deref().filter(|sha| is_oid(sha)) {
                let key = format!("{base}-{head}-{blob}");
                file.patch = fs::read_to_string(path.with_extension("patches").join(key)).ok();
            }
        }
    }
    diff
}

#[derive(Serialize)]
pub struct CachedReview {
    #[serde(flatten)]
    diff: ReviewDiff,
    conversation: serde_json::Value,
}

#[tauri::command]
pub async fn gh_cached_review_diff(
    app: AppHandle,
    owner: String,
    repo: String,
    number: u64,
) -> AppResult<Option<CachedReview>> {
    let Some(credentials) = creds::load_credentials()? else {
        return Ok(None);
    };
    let path = cache_path(&app, &credentials, &owner, &repo, number)?;
    tokio::task::spawn_blocking(move || match fs::read(&path) {
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(diff) => Ok(Some(CachedReview {
                diff: include_missing_patches(&path, diff),
                conversation: super::discussion_cache::read(&path),
            })),
            Err(error) => {
                tracing::warn!("offline review cache could not be decoded: {error}");
                Ok(None)
            }
        },
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    })
    .await
    .map_err(|error| AppError::Other(format!("read offline review cache: {error}")))?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineReviewTarget {
    owner: String,
    repo: String,
    number: u64,
    updated_at: DateTime<Utc>,
    head: Option<String>,
    base: Option<String>,
}

impl OfflineReviewTarget {
    fn covered_by(&self, pull: &PullDetail) -> bool {
        pull.updated_at > self.updated_at
            || (pull.updated_at == self.updated_at
                && self.head.as_deref().is_none_or(|sha| pull.head.sha == sha)
                && self.base.as_deref().is_none_or(|sha| pull.base.sha == sha))
    }
}

fn same_revision(left: &PullDetail, right: &PullDetail) -> bool {
    left.head.sha == right.head.sha && left.base.sha == right.base.sha
}

async fn fetch_review(
    state: &AppState,
    credentials: &StoredCredentials,
    owner: &str,
    repo: &str,
    number: u64,
    cached: Option<ReviewDiff>,
) -> AppResult<ReviewDiff> {
    let instance = GitHubInstance::from_host(&credentials.host)?;
    let api = &instance.api_url;
    let token = &credentials.token;
    let before = github::get_pull_at(state, api, token, owner, repo, number).await?;
    if let Some(review) = cached.filter(|review| same_revision(&review.pull, &before)) {
        return Ok(ReviewDiff {
            pull: before,
            files: review.files,
        });
    }
    let files = github::list_pull_files_at(state, api, token, owner, repo, number).await?;
    let pull = github::get_pull_at(state, api, token, owner, repo, number).await?;
    if !same_revision(&before, &pull) {
        return Err(AppError::Other(
            "The pull request changed while loading its diff. Refresh and try again.".into(),
        ));
    }
    Ok(ReviewDiff { pull, files })
}

fn read_review(path: &Path) -> Option<ReviewDiff> {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
}

async fn save_review(path: PathBuf, review: ReviewDiff) -> AppResult<(ReviewDiff, AppResult<()>)> {
    tokio::task::spawn_blocking(move || {
        // Foreground and background writers share these files. Preserve any
        // newer snapshot that arrived since this request started.
        static WRITES: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _write = WRITES
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let result = (|| {
            if read_review(&path)
                .is_some_and(|previous| previous.pull.updated_at > review.pull.updated_at)
            {
                return Ok(());
            }
            let bytes = serde_json::to_vec(&review)?;
            write_snapshot(&path, &bytes)?;
            Ok::<_, AppError>(())
        })();
        (review, result)
    })
    .await
    .map_err(|error| AppError::Other(format!("save offline review: {error}")))
}

#[tauri::command]
pub async fn gh_review_diff(
    app: AppHandle,
    state: State<'_, AppState>,
    owner: String,
    repo: String,
    number: u64,
) -> AppResult<ReviewDiff> {
    let credentials = creds::load_credentials()?.ok_or(AppError::NotSignedIn)?;
    let review = fetch_review(&state, &credentials, &owner, &repo, number, None).await?;
    let Ok(path) = cache_path(&app, &credentials, &owner, &repo, number) else {
        return Ok(review);
    };
    let review = include_missing_patches(&path, review);
    // Warm full text only for opened PRs, never the entire watched mirror.
    // Fetch immutable objects serially and reuse this request's credential.
    let missing: Vec<_> = review
        .files
        .iter()
        .filter(|f| f.status != "removed")
        .filter_map(|f| {
            let sha = f.sha.as_ref()?;
            let file = blob_path(&path, sha)?;
            (!file.exists()).then(|| (sha.clone(), file))
        })
        .collect();
    if !missing.is_empty() {
        let generation = creds::auth_generation();
        tauri::async_runtime::spawn(async move {
            static GATE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
            let Ok(_permit) = GATE.acquire().await else {
                return;
            };
            let state = app.state::<AppState>();
            for (sha, file) in missing {
                if generation != creds::auth_generation() {
                    break;
                }
                if file.exists() {
                    continue;
                }
                match super::pulls::fetch_content(
                    &state,
                    &credentials.token,
                    &owner,
                    &repo,
                    "",
                    "",
                    Some(&sha),
                )
                .await
                {
                    Ok(text) => {
                        let _ = write_snapshot(&file, text.as_bytes());
                    }
                    Err(AppError::Http(_))
                    | Err(AppError::Upstream {
                        status: 401 | 403 | 429,
                        ..
                    }) => break,
                    Err(_) => continue,
                }
            }
        });
    }
    let (review, result) = save_review(path, review).await?;
    if let Err(error) = result {
        tracing::warn!("could not save review for offline use: {error}");
    }
    Ok(review)
}

#[tauri::command]
pub async fn gh_refresh_review_cache(
    app: AppHandle,
    state: State<'_, AppState>,
    host: String,
    reviews: Vec<OfflineReviewTarget>,
) -> AppResult<Vec<&'static str>> {
    if reviews.is_empty() || reviews.len() > 128 {
        return Err(AppError::Other("Invalid offline review batch size".into()));
    }
    let generation = creds::auth_generation();
    // The blocking keyring lookup happens once, including for all-cache-hit
    // passes. Drop the credentials at return instead of caching across runs.
    let Some(credentials) = tokio::task::spawn_blocking(creds::load_credentials)
        .await
        .map_err(|error| AppError::Other(format!("read offline account: {error}")))??
    else {
        return Ok(vec!["paused"]);
    };
    let instance = GitHubInstance::from_host(&credentials.host)?;
    if !instance.host.eq_ignore_ascii_case(&host) {
        return Ok(vec!["paused"]);
    }
    let start = std::time::Instant::now();
    let mut outcomes = Vec::with_capacity(reviews.len());
    for review in reviews {
        if generation != creds::auth_generation() {
            outcomes.push("paused");
            break;
        }
        let outcome = refresh_one(&app, &state, &credentials, generation, review).await?;
        outcomes.push(outcome);
        if outcome == "saved" {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        }
        // Give newly detected updates priority over long backfills.
        if outcome == "paused" || start.elapsed() >= std::time::Duration::from_secs(2) {
            break;
        }
    }
    Ok(outcomes)
}

async fn refresh_one(
    app: &AppHandle,
    state: &AppState,
    credentials: &StoredCredentials,
    generation: u64,
    review: OfflineReviewTarget,
) -> AppResult<&'static str> {
    let path = cache_path(app, credentials, &review.owner, &review.repo, review.number)?;
    let read_path = path.clone();
    let cached = tokio::task::spawn_blocking(move || read_review(&read_path))
        .await
        .map_err(|error| AppError::Other(format!("read offline review: {error}")))?;
    if cached
        .as_ref()
        .is_some_and(|entry| review.covered_by(&entry.pull))
    {
        return Ok("current");
    }
    if generation != creds::auth_generation() {
        return Ok("paused");
    }
    let snapshot = match fetch_review(
        state,
        credentials,
        &review.owner,
        &review.repo,
        review.number,
        cached,
    )
    .await
    {
        Ok(snapshot) => snapshot,
        Err(AppError::Http(error)) if error.is_connect() || error.is_timeout() => {
            return Ok("paused")
        }
        Err(AppError::Upstream {
            status: 401 | 429, ..
        }) => return Ok("paused"),
        Err(AppError::Upstream { status: 403, body })
            if body.to_ascii_lowercase().contains("rate limit") =>
        {
            return Ok("paused")
        }
        Err(AppError::Upstream {
            status: 403 | 404 | 410 | 422 | 451,
            ..
        }) => return Ok("unavailable"),
        Err(_) => return Ok("retry"),
    };
    if generation != creds::auth_generation() {
        return Ok("paused");
    }
    if !review.covered_by(&snapshot.pull) {
        return Ok("retry");
    }
    let (_, result) = save_review(path.clone(), snapshot).await?;
    result?;
    if generation == creds::auth_generation() {
        super::discussion_cache::refresh(
            state,
            credentials,
            path,
            &review.owner,
            &review.repo,
            review.number,
        )
        .await;
    }
    Ok("saved")
}

/// GitHub commits are immutable. Keep a credential-scoped copy so a commit
/// review can be reopened offline without depending on the PR's current head.
#[tauri::command]
pub async fn gh_commit_review(
    app: AppHandle,
    state: State<'_, AppState>,
    owner: String,
    repo: String,
    sha: String,
    offline: bool,
) -> AppResult<super::git::CommitReview> {
    use super::git::{is_commit_id, CommitReview};

    if !is_commit_id(&sha) {
        return Err(AppError::Other("Expected a full commit ID".into()));
    }
    let sha = sha.to_ascii_lowercase();
    let credentials = creds::load_credentials()?.ok_or(AppError::NotSignedIn)?;
    let instance = GitHubInstance::from_host(&credentials.host)?;
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|error| AppError::Other(format!("locate commit cache: {error}")))?;
    let path = snapshot_path(
        &root.join("commits"),
        &credentials.host,
        &credentials.token,
        &owner,
        &repo,
        &sha,
    );
    let read_path = path.clone();
    if let Some(cached) = tokio::task::spawn_blocking(move || {
        fs::read(read_path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<CommitReview>(&bytes).ok())
    })
    .await
    .map_err(|error| AppError::Other(format!("read commit cache: {error}")))?
    {
        return Ok(cached);
    }
    if offline {
        return Err(AppError::Other("This commit has no offline copy. Open it while connected or review it from a local checkout.".into()));
    }

    #[derive(Deserialize)]
    struct GitHubCommit {
        sha: String,
        html_url: Option<String>,
        commit: CommitMetadata,
        parents: Vec<Parent>,
        #[serde(default)]
        files: Vec<PullFile>,
    }
    #[derive(Deserialize)]
    struct Parent {
        sha: String,
    }
    #[derive(Deserialize)]
    struct CommitMetadata {
        message: String,
        author: Option<CommitAuthor>,
    }
    #[derive(Deserialize)]
    struct CommitAuthor {
        name: String,
        date: String,
    }

    let url = format!(
        "{}/repos/{}/{}/commits/{}",
        instance.api_url,
        urlencoding::encode(&owner),
        urlencoding::encode(&repo),
        sha
    );
    let mut review: Option<CommitReview> = None;
    for page in 1..=30 {
        let response = github::auth_request(&state, &credentials.token, reqwest::Method::GET, &url)
            .query(&[("per_page", 100), ("page", page)])
            .send()
            .await?;
        let response = crate::clients::check(response).await?;
        let has_more = response
            .headers()
            .get(reqwest::header::LINK)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|link| link.contains("rel=\"next\""));
        let result: GitHubCommit = response.json().await?;
        if result.sha != sha {
            return Err(AppError::Other("GitHub returned a different commit".into()));
        }
        let entry = review.get_or_insert_with(|| {
            let (author, date) = result
                .commit
                .author
                .map(|author| (author.name, author.date))
                .unwrap_or_default();
            CommitReview {
                sha: result.sha,
                parent: result.parents.into_iter().next().map(|parent| parent.sha),
                message: result.commit.message,
                author,
                date,
                url: result.html_url,
                files: Vec::new(),
            }
        });
        entry.files.extend(result.files);
        if !has_more {
            break;
        }
        if page == 30 {
            return Err(AppError::Other(
                "GitHub did not return the complete commit diff. Review it from a local checkout."
                    .into(),
            ));
        }
    }
    let review = review.expect("at least one commit page");
    tokio::task::spawn_blocking(move || {
        let saved = serde_json::to_vec(&review)
            .map_err(AppError::from)
            .and_then(|bytes| write_snapshot(&path, &bytes).map_err(AppError::from));
        if let Err(error) = saved {
            tracing::warn!("could not save commit for offline use: {error}");
        }
        review
    })
    .await
    .map_err(|error| AppError::Other(format!("save commit review: {error}")))
}

#[cfg(test)]
mod review_cache_tests {
    use super::*;

    #[test]
    fn syncing_a_repository_keeps_more_than_forty_reviews() {
        let directory = tempfile::tempdir().unwrap();
        let payload = br#"{"files":[]}"#;
        for number in 1..=45 {
            let path = snapshot_path(
                directory.path(),
                "github.com",
                "token",
                "org",
                "repo",
                number,
            );
            write_snapshot(&path, payload).unwrap();
        }
        let first = snapshot_path(directory.path(), "github.com", "token", "org", "repo", 1);
        assert_eq!(fs::read(first).unwrap(), payload);
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 45);
    }

    #[test]
    fn cached_diff_survives_reopening_and_is_scoped_to_the_saved_credential() {
        let directory = tempfile::tempdir().unwrap();
        let path = snapshot_path(
            directory.path(),
            "github.com",
            "first-session",
            "Org",
            "Repo",
            12,
        );
        let payload = br#"{"files":[{"filename":"review.md"}]}"#;
        write_snapshot(&path, payload).unwrap();

        let reopened = snapshot_path(
            directory.path(),
            "GITHUB.COM",
            "first-session",
            "org",
            "repo",
            12,
        );
        assert_eq!(fs::read(&reopened).unwrap(), payload);
        for other in [
            snapshot_path(
                directory.path(),
                "github.com",
                "second-session",
                "org",
                "repo",
                12,
            ),
            snapshot_path(
                directory.path(),
                "example.com",
                "first-session",
                "org",
                "repo",
                12,
            ),
            snapshot_path(
                directory.path(),
                "github.com",
                "first-session",
                "org",
                "repo",
                13,
            ),
        ] {
            assert!(fs::read(&other).is_err());
        }
    }
}
