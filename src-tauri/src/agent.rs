//! Local desktop handoff. The frontend owns tab identity and confirms navigation.
#[tauri::command]
pub fn agent_ready(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the main window can accept reviews".into());
    }
    #[cfg(target_os = "linux")]
    linux::start(window)?;
    Ok(())
}

#[cfg(target_os = "linux")]
mod linux {
    use serde_json::{json, Value};
    use std::{
        fs,
        io::{self, BufRead, BufReader, Read, Write},
        os::unix::{
            fs::{FileTypeExt, MetadataExt, PermissionsExt},
            net::{UnixListener, UnixStream},
        },
        path::PathBuf,
        sync::{mpsc, OnceLock},
        time::Duration,
    };
    use tauri::{Emitter, Listener, Manager};

    fn bind() -> io::Result<UnixListener> {
        let dir = PathBuf::from(
            std::env::var_os("XDG_RUNTIME_DIR")
                .ok_or_else(|| io::Error::other("Missing desktop runtime directory"))?,
        );
        let meta = fs::symlink_metadata(&dir)?;
        let uid = fs::metadata("/proc/self")?.uid();
        if !dir.is_absolute() || !meta.is_dir() || meta.uid() != uid || meta.mode() & 0o077 != 0 {
            return Err(io::Error::other(
                "Expected a private desktop runtime directory",
            ));
        }
        let path = dir.join("reviewly-tabs.sock");
        if let Ok(existing) = fs::symlink_metadata(&path) {
            if !existing.file_type().is_socket() || existing.uid() != uid {
                return Err(io::Error::other("Unexpected file at Reviewly socket path"));
            }
            match UnixStream::connect(&path) {
                Err(e) if e.kind() == io::ErrorKind::ConnectionRefused => fs::remove_file(&path)?,
                _ => return Err(io::Error::other("Reviewly socket already in use")),
            }
        }
        let listener = UnixListener::bind(&path)?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
        Ok(listener)
    }

    pub fn start(window: tauri::WebviewWindow) -> Result<(), String> {
        static STARTED: OnceLock<()> = OnceLock::new();
        if STARTED.get().is_some() {
            return Ok(());
        }
        let listener = bind().map_err(|e| e.to_string())?;
        let app = window.app_handle().clone();
        STARTED.get_or_init(|| {
            std::thread::spawn(move || {
                for (id, stream) in listener.incoming().enumerate() {
                    let Ok(mut stream) = stream else { continue };
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
                    let mut line = String::new();
                    if BufReader::new((&stream).take(16384))
                        .read_line(&mut line)
                        .is_err()
                        || !line.ends_with('\n')
                    {
                        continue;
                    }
                    let Ok(request) = serde_json::from_str::<Value>(&line) else {
                        continue;
                    };
                    let (tx, rx) = mpsc::sync_channel(1);
                    let event = format!("reviewly-answer-{id}");
                    let token = app.once(event.clone(), move |reply| {
                        let _ = tx.send(reply.payload().to_owned());
                    });
                    let sent = app.emit_to(
                        "main",
                        "reviewly-request",
                        json!({
                            "request": request, "reply": event,
                        }),
                    );
                    let result = if sent.is_ok() {
                        rx.recv_timeout(Duration::from_secs(15)).ok()
                    } else {
                        None
                    };
                    app.unlisten(token);
                    let response = result.unwrap_or_else(|| {
                        json!({"error":"Reviewly did not confirm the request"}).to_string()
                    });
                    if request["op"] != "list"
                        && serde_json::from_str::<Value>(&response)
                            .is_ok_and(|value| value.get("tab").is_some())
                    {
                        crate::tray::bring_to_front(&app);
                    }
                    let _ = writeln!(stream, "{response}");
                }
            });
        });
        Ok(())
    }
}
