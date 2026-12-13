use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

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

#[tauri::command]
pub async fn auth_status(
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
    if !network_available {
        return Ok(AuthStatus {
            signed_in: true,
            offline: true,
            viewer: None,
            host: instance.host,
        });
    }
    let status = AuthStatus::from_probe(
        instance.host,
        github::viewer(&state, &credentials.token).await,
    );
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
    let _ = app.emit("auth:ready", &viewer);
    Ok(viewer)
}

#[cfg(test)]
mod auth_status_tests {
    use super::*;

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
