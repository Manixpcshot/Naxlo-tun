//! Naxlo — Rust (Tauri) edition.
//!
//! Lean scope: the same React UI as the Electron app, backed by Rust
//! commands. Subscriptions, server lists, local-proxy connect/disconnect,
//! settings, the encrypted vault and trilingual errors all mirror the
//! Electron main process; TUN mode and silent self-update remain
//! Electron-only for now.

mod commands;
mod ids;
mod l10n;
mod manager;
mod mask;
mod models;
mod net;
mod parse;
mod runner;
mod settings;
mod state;
mod submeta;
mod subscription;
mod sysproxy;
mod chrome;
mod profiles;
mod tray;
mod update;
mod util;
mod vault;
mod xray_config;
mod xray_core;

use state::AppCore;
use tauri::{Manager, WindowEvent};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .setup(|app| {
            let handle = app.handle().clone();
            let base_dir = app.path().app_data_dir()?;
            let core = AppCore::new(handle, base_dir);
            app.manage(core);
            let core = app.state::<AppCore>();
            core.bootstrap();
            tray::init(app)?;
            tray::refresh(app.handle());
            // Window + tray icons follow the appearance setting.
            {
                let theme = core.lock().settings.theme.clone();
                chrome::apply(app.handle(), &theme);
            }
            // A launch check, mirroring the Electron edition: ask GitHub a few
            // seconds in, and say something only when a newer release exists.
            {
                let auto_update = core.lock().settings.auto_update;
                if auto_update {
                    let handle = app.handle().clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_secs(8)).await;
                        let _ = commands::perform_update_check(&handle, true).await;
                    });
                }
            }
            // Keep the OS autostart entry in sync with the stored setting.
            {
                use tauri_plugin_autostart::ManagerExt;
                let auto_start = core.lock().settings.auto_start;
                let result = if auto_start {
                    app.autolaunch().enable()
                } else {
                    app.autolaunch().disable()
                };
                if let Err(e) = result {
                    core.log("warn", "settings", &format!("autostart sync failed: {}", e));
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_state,
            commands::app_info,
            commands::app_check_update,
            commands::app_download_update,
            commands::app_install_update,
            commands::app_is_admin,
            commands::app_relaunch_elevated,
            commands::app_exit,
            commands::servers_list,
            commands::servers_reveal,
            commands::servers_select,
            commands::servers_remove,
            commands::servers_clear,
            commands::servers_pin,
            commands::servers_test,
            commands::servers_test_all,
            commands::servers_latency,
            commands::clipboard_write_link,
            commands::panic_disconnect,
            commands::subscription_save,
            commands::subscription_refresh,
            commands::subscription_remove,
            commands::subscription_reveal,
            commands::subscription_clear,
            commands::subscription_import_file,
            commands::speed_test,
            commands::stats_get,
            commands::stats_clear,
            commands::connect,
            commands::disconnect,
            commands::settings_get,
            commands::settings_set,
            commands::profiles_list,
            commands::profiles_capture,
            commands::profiles_rename,
            commands::profiles_move,
            commands::profiles_remove,
            commands::profiles_apply,
            commands::core_ensure,
            commands::core_pick,
            commands::core_check_update,
            commands::logs_get,
            commands::logs_clear,
            commands::window_minimize,
            commands::window_toggle_maximize,
            commands::window_close,
            commands::shell_open
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    // Mirror the Electron exit-warning: never close silently
                    // while the proxy is running.
                    api.prevent_close();
                    let handle = window.app_handle().clone();
                    std::thread::spawn(move || manager::guarded_close(&handle, true));
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building naxlo")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                manager::cleanup_sync(app_handle);
            }
        });
}
