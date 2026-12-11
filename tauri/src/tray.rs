//! System tray — port of the Electron `tray.ts`.
//!
//! Shows the connection state, quick connect/disconnect actions, an
//! "open" item and a guarded quit. `refresh` is called from
//! `AppCore::emit_state` so the menu/tooltip always match the app state.

use tauri::menu::{CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager};

use crate::manager;
use crate::state::AppCore;

pub const TRAY_ID: &str = "naxlo-tray";

fn lang(app: &AppHandle) -> String {
    app.try_state::<AppCore>()
        .map(|core| core.lock().settings.language.clone())
        .unwrap_or_else(|| "en".to_string())
}

/** Replace the tray image — the per-theme icons in `crate::chrome`. */
pub fn set_icon(app: &AppHandle, image: tauri::image::Image<'static>) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_icon(Some(image));
    }
}

/// [status, connect, disconnect, open, quit]
fn labels(app: &AppHandle) -> Vec<&'static str> {
    match lang(app).as_str() {
        "fa" => vec![
            "وضعیت",
            "متصل شو",
            "قطع کن",
            "باز کردن naxlo",
            "خروج",
            "پروفایل‌ها",
        ],
        "tr" => vec![
            "Durum",
            "Bağlan",
            "Bağlantıyı kes",
            "naxlo'yu aç",
            "Çıkış",
            "Profiller",
        ],
        _ => vec!["Status", "Connect", "Disconnect", "Open naxlo", "Quit", "Profiles"],
    }
}

fn build_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let t = labels(app);
    let (connected, active_name) = app
        .try_state::<AppCore>()
        .map(|core| {
            let g = core.lock();
            (g.runner.is_some(), g.state.active_server_name.clone())
        })
        .unwrap_or((false, None));
    let status_text = if connected {
        match active_name {
            Some(name) => format!("{} — {}", t[0], name),
            None => t[0].to_string(),
        }
    } else {
        t[0].to_string()
    };
    let (profiles, active_id, language) = app
        .try_state::<AppCore>()
        .map(|core| {
            let g = core.lock();
            (
                g.profiles.profiles.clone(),
                g.profiles.active_id.clone(),
                g.settings.language.clone(),
            )
        })
        .unwrap_or_default();

    let mut builder = MenuBuilder::new(app)
        .item(
            &MenuItemBuilder::with_id("state", status_text)
                .enabled(false)
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("connect", t[1])
                .enabled(!connected)
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("disconnect", t[2])
                .enabled(connected)
                .build(app)?,
        )
        .separator();

    // Saved profiles, one click away — the same list, in the same order, that
    // the Settings page shows, with a check on the one applied last. Applying a
    // profile that would rebuild a live tunnel asks in the window first.
    if !profiles.is_empty() {
        let mut submenu = SubmenuBuilder::with_id(app, "profiles", t[5]);
        for profile in profiles.iter() {
            submenu = submenu.item(
                &CheckMenuItemBuilder::with_id(
                    format!("profile:{}", profile.id),
                    crate::l10n::pick(&profile.name, &language),
                )
                .checked(active_id.as_deref() == Some(profile.id.as_str()))
                .build(app)?,
            );
        }
        builder = builder.item(&submenu.build()?).separator();
    }

    builder
        .item(&MenuItemBuilder::with_id("open", t[3]).build(app)?)
        .item(&MenuItemBuilder::with_id("quit", t[4]).build(app)?)
        .build()
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Create the tray icon (called once from `setup`).
pub fn init(app: &App) -> tauri::Result<()> {
    let menu = build_menu(app.handle())?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))?)
        .icon_as_template(false)
        .tooltip("naxlo")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            match id {
                "open" => show_main_window(app),
                "connect" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = manager::do_connect(&handle, None).await;
                    });
                }
                "disconnect" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        manager::do_disconnect(&handle, "tray").await;
                    });
                }
                "quit" => {
                    // Same guard as the window close button.
                    let handle = app.clone();
                    std::thread::spawn(move || manager::guarded_close(&handle, false));
                }
                other if other.starts_with("profile:") => {
                    let profile_id = other.trim_start_matches("profile:").to_string();
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Err(message) =
                            crate::commands::apply_profile(&handle, &profile_id, false, "tray").await
                        {
                            let Some(core) = handle.try_state::<AppCore>() else {
                                return;
                            };
                            // Command errors travel as a JSON LString; log the readable part.
                            let text = serde_json::from_str::<crate::l10n::LString>(&message)
                                .map(|value| value.en)
                                .unwrap_or(message);
                            core.log("warn", "profiles", &format!("tray profile apply failed: {}", text));
                        }
                    });
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// Rebuild the tray menu + tooltip from the current state.
pub fn refresh(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return };
    if let Ok(menu) = build_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
    let connected = app
        .try_state::<AppCore>()
        .map(|core| core.lock().runner.is_some())
        .unwrap_or(false);
    let status = match (lang(app).as_str(), connected) {
        ("fa", true) => "متصل",
        ("fa", false) => "قطع",
        ("tr", true) => "Bağlı",
        ("tr", false) => "Bağlı değil",
        (_, true) => "Connected",
        (_, false) => "Not connected",
    };
    let _ = tray.set_tooltip(Some(&format!("naxlo — {}", status)));
}
