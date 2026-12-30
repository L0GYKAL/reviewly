//! Linux memory telemetry and recovery live outside the WebKit process.
use std::cell::Cell;
use std::time::{Duration, Instant};

fn parse_reading(info: &str, psi: &str) -> Option<(u64, f64)> {
    let available = info.lines().find_map(|s| s.strip_prefix("MemAvailable:"))?;
    let kib = available.split_whitespace().next()?.parse::<u64>().ok()?;
    let stalls = psi
        .lines()
        .find_map(|line| {
            line.strip_prefix("full ")?
                .split_whitespace()
                .find_map(|s| s.strip_prefix("avg10="))?
                .parse::<f64>()
                .ok()
        })
        .unwrap_or(0.0);
    Some((kib / 1024, stalls))
}

pub fn reading() -> Option<(u64, f64)> {
    parse_reading(
        &std::fs::read_to_string("/proc/meminfo").ok()?,
        &std::fs::read_to_string("/proc/pressure/memory").unwrap_or_default(),
    )
}

fn ready(sample: Option<(u64, f64)>) -> bool {
    sample.map_or(true, |(mib, stalls)| mib >= 768 && stalls < 10.0)
}

pub fn install(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    use gtk::{glib, prelude::*};
    use webkit2gtk::{WebProcessTerminationReason, WebViewExt};

    window.with_webview(|platform| {
        let failures = Cell::new(0u32);
        let last = Cell::new(None::<Instant>);
        platform.inner().connect_web_process_terminated(move |view, reason| {
            if reason == WebProcessTerminationReason::TerminatedByApi {
                return;
            }
            let now = Instant::now();
            let count = if last.replace(Some(now)).is_some_and(|t| t.elapsed() < Duration::from_secs(120)) {
                failures.get().saturating_add(1)
            } else { 1 };
            failures.set(count);
            tracing::warn!(?reason, count, "Reviewly renderer terminated");
            let weak = view.downgrade();
            // The native prompt also works when there is no renderer left.
            let dialog = gtk::MessageDialog::builder()
                .text("Reviewly’s display process stopped")
                .secondary_text(if count <= 3 {
                    "Your saved work is on disk. Reviewly will reload when memory is available."
                } else {
                    "Automatic reload paused after repeated crashes. Close other apps and try again."
                })
                .build();
            if let Some(parent) = view.toplevel().and_then(|w| w.downcast::<gtk::Window>().ok()) {
                dialog.set_transient_for(Some(&parent));
                dialog.set_destroy_with_parent(true);
            }
            dialog.add_button("Reload now", gtk::ResponseType::Accept);
            let retry = weak.clone();
            dialog.connect_response(move |dialog, _| {
                dialog.hide();
                if let Some(view) = retry.upgrade() {
                    view.reload();
                }
            });
            dialog.show_all();
            if count > 3 { return; }
            let started = Instant::now();
            let delay = Duration::from_secs(1 << (count-1));
            glib::timeout_add_local(Duration::from_secs(1), move || {
                let Some(view) = weak.upgrade() else { return glib::ControlFlow::Break; };
                if !dialog.is_visible() { return glib::ControlFlow::Break; }
                if started.elapsed() < delay || !ready(reading()) {
                    return glib::ControlFlow::Continue;
                }
                dialog.hide();
                view.reload();
                glib::ControlFlow::Break
            });
        });
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn memory_and_stalls() {
        let info = "MemTotal: 5000000 kB\nMemAvailable: 1048576 kB";
        assert_eq!(parse_reading(info, ""), Some((1024, 0.0)));
        assert_eq!(parse_reading("", ""), None);
        let reading = parse_reading(info, "some avg10=50.00\nfull avg10=11.50 avg60=2");
        assert_eq!(reading, Some((1024, 11.5)));
        assert!(!ready(reading));
        assert!(!ready(Some((511, 0.0))));
        assert!(ready(Some((800, 1.0))));
    }
}
