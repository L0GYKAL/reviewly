# Linux desktop recovery

Install `reviewly-supervised` next to the real `reviewly` executable. Point the desktop entry and the command on PATH at the script. Keep the executable in a versioned directory outside PATH so the script cannot launch itself. No login service is enabled.

A normal launch starts a transient user service. Subsequent launches use Reviewly’s single-instance handler to present the existing window. On desktops without a systemd user manager the script launches the executable directly.

* WebKit crashes are handled by the Linux window. The native prompt allows a manual reload while memory is low. Three automatic reloads are allowed before repeated failures require user input.
* If the main process dies, systemd waits eight seconds before trying again. Starts are limited to three in three minutes. A normal app quit stops the service. To stop it explicitly, run `systemctl --user stop reviewly-desktop.service`.
* The renderer and app use the normal saved-session preference on recovery. A crash can lose text that never reached local storage.

Check the running process and event log with `systemctl --user status reviewly-desktop.service` and `journalctl --user -u reviewly-desktop.service`. To roll back, quit and point the launcher at the previous binary.
