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

const MAX_REVIEWS: usize = 40;
const MAX_BYTES: u64 = 100 * 1024 * 1024;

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
    number: u64,
) -> PathBuf {
    let mut identity = Sha256::new();
    for part in [
        host.to_ascii_lowercase(),
        token.to_owned(),
        owner.to_ascii_lowercase(),
        repo.to_ascii_lowercase(),
        number.to_string(),
    ] {
        identity.update((part.len() as u64).to_le_bytes());
        identity.update(part.as_bytes());
    }
    directory.join(format!("{:x}.json", identity.finalize()))
}

fn write_snapshot(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err(io::Error::other("review is larger than the offline cache"));
    }
    static WRITES: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _write = WRITES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let directory = path.parent().expect("review cache directory");
    fs::create_dir_all(directory)?;
    let mut draft = tempfile::NamedTempFile::new_in(directory)?;
    draft.write_all(bytes)?;
    draft.as_file().sync_all()?;
    draft.persist(path)?;
    let mut entries: Vec<_> = fs::read_dir(directory)?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let path = entry.path();
            let metadata = entry.metadata().ok()?;
            (metadata.is_file() && path.extension().is_some_and(|ext| ext == "json"))
                .then(|| (metadata.modified().ok(), metadata.len(), path))
        })
        .collect();
    entries.sort_unstable_by(|left, right| right.0.cmp(&left.0));
    let mut bytes_kept = 0;
    for (index, (_, size, candidate)) in entries.into_iter().enumerate() {
        if index < MAX_REVIEWS && bytes_kept + size <= MAX_BYTES {
            bytes_kept += size;
        } else {
            let _ = fs::remove_file(candidate);
        }
    }
    Ok(())
}

fn cache_path(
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

#[tauri::command]
pub async fn gh_cached_review_diff(
    app: AppHandle,
    owner: String,
    repo: String,
    number: u64,
) -> AppResult<Option<ReviewDiff>> {
    let Some(credentials) = creds::load_credentials()? else {
        return Ok(None);
    };
    let path = cache_path(&app, &credentials, &owner, &repo, number)?;
    tokio::task::spawn_blocking(move || match fs::read(&path) {
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(review) => Ok(Some(review)),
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

#[tauri::command]
pub async fn gh_review_diff(
    app: AppHandle,
    state: State<'_, AppState>,
    owner: String,
    repo: String,
    number: u64,
) -> AppResult<ReviewDiff> {
    let credentials = creds::load_credentials()?.ok_or(AppError::NotSignedIn)?;
    let instance = GitHubInstance::from_host(&credentials.host)?;
    let api = &instance.api_url;
    let before =
        github::get_pull_at(&state, api, &credentials.token, &owner, &repo, number).await?;
    let files =
        github::list_pull_files_at(&state, api, &credentials.token, &owner, &repo, number).await?;
    let pull = github::get_pull_at(&state, api, &credentials.token, &owner, &repo, number).await?;
    if before.head.sha != pull.head.sha || before.base.sha != pull.base.sha {
        return Err(AppError::Other(
            "The pull request changed while loading its diff. Refresh and try again.".into(),
        ));
    }
    let review = ReviewDiff { pull, files };
    if let Ok(path) = cache_path(&app, &credentials, &owner, &repo, number) {
        let cache = tokio::task::spawn_blocking(move || {
            let bytes = serde_json::to_vec(&review).map_err(AppError::from)?;
            let result = write_snapshot(&path, &bytes);
            Ok::<_, AppError>((review, result))
        })
        .await
        .map_err(|error| AppError::Other(format!("save offline review: {error}")))?;
        let (review, result) = cache?;
        if let Err(error) = result {
            tracing::warn!("could not save review for offline use: {error}");
        }
        return Ok(review);
    }
    Ok(review)
}

#[cfg(test)]
mod review_cache_tests {
    use super::*;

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
