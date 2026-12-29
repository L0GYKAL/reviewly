use gtk::gdk::{keys::constants::F11, ModifierType, WindowState};
use gtk::glib::Propagation;
use gtk::prelude::*;
use std::cell::Cell;
use std::rc::Rc;

// The compositor can change fullscreen independently of Tauri's last request.
fn toggle(window: &tauri::WebviewWindow, native: &gtk::ApplicationWindow) -> tauri::Result<()> {
    let fullscreen = native
        .window()
        .is_some_and(|surface| surface.state().contains(WindowState::FULLSCREEN));
    window.set_fullscreen(!fullscreen)
}

#[tauri::command]
pub fn toggle_linux_fullscreen(window: tauri::WebviewWindow) -> Result<(), String> {
    window
        .gtk_window()
        .and_then(|native| toggle(&window, &native))
        .map_err(|error| error.to_string())
}

// GTK dispatches the window signal before forwarding keys to the focused WebKit widget.
// Consume plain F11 here so the web shortcut cannot toggle it a second time.
pub fn install(window: tauri::WebviewWindow) -> tauri::Result<()> {
    let native = window.gtk_window()?;
    let held = Rc::new(Cell::new(false));
    let pressed = held.clone();
    native.connect_key_press_event(move |native, event| {
        if event.keyval() != F11
            || event.state().intersects(
                ModifierType::SHIFT_MASK
                    | ModifierType::CONTROL_MASK
                    | ModifierType::MOD1_MASK
                    | ModifierType::SUPER_MASK
                    | ModifierType::META_MASK
                    | ModifierType::HYPER_MASK,
            )
        {
            return Propagation::Proceed;
        }
        if !pressed.replace(true) {
            if let Err(error) = toggle(&window, native) {
                tracing::warn!("Could not toggle fullscreen: {error}");
            }
        }
        Propagation::Stop
    });
    let released = held.clone();
    native.connect_key_release_event(move |_, event| {
        if event.keyval() == F11 && released.replace(false) {
            return Propagation::Stop;
        }
        Propagation::Proceed
    });
    native.connect_focus_out_event(move |_, _| {
        held.set(false);
        Propagation::Proceed
    });
    Ok(())
}
