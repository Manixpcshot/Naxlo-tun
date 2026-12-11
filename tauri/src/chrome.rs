//! Per-theme window and tray icons — the Rust sibling of
//! `src/main/lib/themeChrome.ts`.
//!
//! `scripts/make-theme-icons.mjs` renders the brand mark once per palette and
//! `tauri.conf.json` ships the folder as a bundle resource, so the window and
//! tray entry follow the appearance setting here too. The `dark` set is
//! pixel-identical to the shipped brand icon; a missing resource (an
//! unpackaged dev run) simply keeps whatever icon is current.

use std::path::PathBuf;

use tauri::{image::Image, AppHandle, Manager};

fn resource(app: &AppHandle, id: &str, file: &str) -> Option<PathBuf> {
    let path = app.path().resource_dir().ok()?.join("themes").join(file.replace("{id}", id));
    path.exists().then_some(path)
}

fn window_icon(app: &AppHandle, id: &str) -> Option<PathBuf> {
    resource(app, id, "{id}.png")
}

fn tray_icon(app: &AppHandle, id: &str) -> Option<PathBuf> {
    resource(app, id, "{id}-tray@2x.png").or_else(|| resource(app, id, "{id}-tray.png"))
}

/// Repaint the main window and the tray entry for `theme`.
pub fn apply(app: &AppHandle, theme: &str) {
    let id = crate::settings::clamp_theme(theme);
    if let Some(path) = window_icon(app, id) {
        if let Some(window) = app.get_webview_window("main") {
            if let Ok(image) = Image::from_path(&path) {
                let _ = window.set_icon(Some(image));
            }
        }
    }
    if let Some(path) = tray_icon(app, id) {
        if let Ok(image) = Image::from_path(&path) {
            crate::tray::set_icon(app, image);
        }
    }
}
