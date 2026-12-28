use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::auth::device::{self, DeviceStart};
use crate::clients::github;
use crate::creds;
use crate::error::{AppError, AppResult};
use crate::github_instance::GitHubInstance;
use crate::state::AppState;

#[derive(Debug, Serialize)]
pub struct AuthStatus {
    pub signed_in: bool,
    pub offline: bool,
    pub viewer: Option<github::Viewer>,
    pub host: String,
}

impl AuthStatus {
    fn signed_out(host: String) -> Self {
        Self {
            signed_in: false,
            offline: false,
            viewer: None,
            host,
        }
    }

    fn from_probe(host: String, probe: AppResult<github::Viewer>) -> Self {
        match probe {
            Ok(viewer) => Self {
                signed_in: true,
                offline: false,
                viewer: Some(viewer),
                host,
            },
            Err(AppError::Upstream { status: 401, .. }) => Self::signed_out(host),
            Err(error) => {
                tracing::warn!("could not verify the saved GitHub session: {error}");
                Self {
                    signed_in: true,
                    offline: true,
                    viewer: None,
                    host,
                }
            }
        }
    }
}

// An offline launch still needs the verified account name to restore the
// right tabs. Store only the login, scoped to the exact host and credential.
fn login_path(directory: &Path, host: &str, token: &str) -> PathBuf {
    let mut hash = Sha256::new();
    for part in [host.to_ascii_lowercase().as_str(), token] {
        hash.update((part.len() as u64).to_le_bytes());
        hash.update(part.as_bytes());
    }
    directory
        .join("viewers")
        .join(format!("{:x}.login", hash.finalize()))
}

fn remember_login(app: &AppHandle, host: &str, token: &str, viewer: &github::Viewer) {
    if let Ok(directory) = app.path().app_cache_dir() {
        let path = login_path(&directory, host, token);
        if std::fs::read_to_string(&path).ok().as_ref() != Some(&viewer.login) {
            if let Err(error) = super::review_cache::write_snapshot(&path, viewer.login.as_bytes())
            {
                tracing::warn!("could not cache offline viewer: {error}");
            }
        }
    }
}

fn offline_viewer(directory: &Path, host: &str, token: &str) -> Option<github::Viewer> {
    let login = std::fs::read_to_string(login_path(directory, host, token)).ok()?;
    if login.is_empty()
        || !login
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        return None;
    }
    Some(github::Viewer {
        html_url: format!("https://{host}/{login}"),
        avatar_url: String::new(),
        name: None,
        login,
    })
}

#[tauri::command]
pub async fn auth_status(
    app: AppHandle,
    state: State<'_, AppState>,
    network_available: Option<bool>,
) -> AppResult<AuthStatus> {
    let network_available = network_available.unwrap_or(true);
    let Some(credentials) = creds::load_credentials()? else {
        let mut status = AuthStatus::signed_out(state.github().host);
        status.offline = !network_available;
        return Ok(status);
    };
    let instance = GitHubInstance::from_host(&credentials.host)?;
    state.set_github(instance.clone());
    let cached_viewer = || {
        offline_viewer(
            &app.path().app_cache_dir().ok()?,
            &credentials.host,
            &credentials.token,
        )
    };
    if !network_available {
        return Ok(AuthStatus {
            signed_in: true,
            offline: true,
            viewer: cached_viewer(),
            host: instance.host,
        });
    }
    let mut status = AuthStatus::from_probe(
        instance.host,
        github::viewer(&state, &credentials.token).await,
    );
    if let Some(viewer) = &status.viewer {
        remember_login(&app, &credentials.host, &credentials.token, viewer);
    } else if status.signed_in && status.offline {
        status.viewer = cached_viewer();
    }
    if !status.signed_in
        && creds::load_credentials()?.is_some_and(|current| {
            current.host == credentials.host && current.token == credentials.token
        })
    {
        let _ = creds::delete_token();
    }
    Ok(status)
}

#[tauri::command]
pub async fn auth_device_start(state: State<'_, AppState>) -> AppResult<DeviceStart> {
    state.set_github(GitHubInstance::default());
    device::start(&state).await
}

#[tauri::command]
pub async fn auth_device_poll(
    app: AppHandle,
    state: State<'_, AppState>,
    device_code: String,
    interval: u64,
) -> AppResult<github::Viewer> {
    let token = device::poll(&state, &device_code, interval, 900).await?;
    creds::save_token("github.com", &token)?;
    let viewer = github::viewer(&state, &token).await?;
    remember_login(&app, "github.com", &token, &viewer);
    let _ = app.emit("auth:ready", &viewer);
    Ok(viewer)
}

#[tauri::command]
pub fn auth_sign_out(app: AppHandle) -> AppResult<()> {
    creds::delete_token()?;
    let _ = app.emit("auth:signed_out", ());
    Ok(())
}

/// Whether the local `gh` CLI is installed and authenticated.
#[tauri::command]
pub async fn auth_gh_available(host: Option<String>) -> bool {
    let host = host.unwrap_or_else(|| "github.com".into());
    let Ok(output) = crate::commands::ai::cli_command("gh")
        .arg("auth")
        .arg("status")
        .arg("--hostname")
        .arg(host)
        .output()
        .await
    else {
        return false;
    };
    output.status.success()
}

/// Read the token from `gh auth token`, verify it works against GitHub, and
/// stash it in the keychain. Returns the viewer profile on success.
#[tauri::command]
pub async fn auth_use_gh_cli(
    app: AppHandle,
    state: State<'_, AppState>,
    host: Option<String>,
) -> AppResult<github::Viewer> {
    let instance = GitHubInstance::from_host(host.as_deref().unwrap_or("github.com"))?;
    let output = crate::commands::ai::cli_command("gh")
        .arg("auth")
        .arg("token")
        .arg("--hostname")
        .arg(&instance.host)
        .output()
        .await
        .map_err(|e| AppError::Auth(format!("failed to spawn gh: {e}")))?;
    if !output.status.success() {
        return Err(AppError::Auth(format!(
            "gh auth token exited {}: {}",
            output.status,
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    let token = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if token.is_empty() {
        return Err(AppError::Auth("gh auth token returned empty output".into()));
    }
    // Verify by hitting /user first so we don't store a stale token.
    state.set_github(instance.clone());
    let viewer = github::viewer(&state, &token).await?;
    creds::save_token(&instance.host, &token)?;
    remember_login(&app, &instance.host, &token, &viewer);
    let _ = app.emit("auth:ready", &viewer);
    Ok(viewer)
}

/// Connect to GitHub Enterprise with a personal access token. The token is
/// verified against that server before it ever reaches the OS keychain.
#[tauri::command]
pub async fn auth_use_token(
    app: AppHandle,
    state: State<'_, AppState>,
    host: String,
    token: String,
) -> AppResult<github::Viewer> {
    let instance = GitHubInstance::from_host(&host)?;
    let token = token.trim();
    if token.is_empty() {
        return Err(AppError::Auth("Enter a personal access token.".into()));
    }
    state.set_github(instance.clone());
    let viewer = github::viewer(&state, token).await?;
    creds::save_token(&instance.host, token)?;
    remember_login(&app, &instance.host, token, &viewer);
    let _ = app.emit("auth:ready", &viewer);
    Ok(viewer)
}

#[cfg(test)]
mod auth_status_tests {
    use super::*;

    #[test]
    fn offline_login_is_scoped_to_the_verified_account() {
        let dir = tempfile::tempdir().unwrap();
        let path = login_path(dir.path(), "github.com", "first");
        crate::commands::review_cache::write_snapshot(&path, b"reader").unwrap();
        assert_eq!(
            offline_viewer(dir.path(), "github.com", "first")
                .unwrap()
                .login,
            "reader"
        );
        assert!(offline_viewer(dir.path(), "github.com", "second").is_none());
        assert!(offline_viewer(dir.path(), "enterprise.example", "first").is_none());
        std::fs::write(path, b"bad/login").unwrap();
        assert!(offline_viewer(dir.path(), "github.com", "first").is_none());
    }

    #[test]
    fn temporary_failures_preserve_the_saved_session() {
        for status in [403, 429, 503] {
            let result = AuthStatus::from_probe(
                "github.example.com".into(),
                Err(AppError::Upstream {
                    status,
                    body: String::new(),
                }),
            );

            assert!(result.signed_in);
            assert!(result.offline);
            assert_eq!(result.host, "github.example.com");
            assert!(result.viewer.is_none());
        }
    }

    #[test]
    fn rejected_credentials_require_sign_in() {
        let result = AuthStatus::from_probe(
            "github.com".into(),
            Err(AppError::Upstream {
                status: 401,
                body: String::new(),
            }),
        );

        assert!(!result.signed_in);
        assert!(!result.offline);
        assert!(result.viewer.is_none());
    }
}
