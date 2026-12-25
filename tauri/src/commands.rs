//! Tauri command surface — mirrors `src/main/ipc.ts`.
//!
//! Errors are `Err(String)` where the string is a JSON-serialized
//! `{ fa, en }` LString; the UI shim parses it back and throws the object so
//! renderer code sees exactly what the Electron preload bridge throws.

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;

use crate::l10n::{l, lt, LString};
use crate::manager;
use crate::models::{
    to_server_view, AppInfo, AppUpdateInfo, CoreStatus, CoreUpdateInfo, FetchReport, LogEntry,
    ServerConfig, ServerView, SpeedResult, StoredSubscription,
};
use crate::profiles::{Profile, ProfileApplyReport, ProfileCapture, ProfileList};
use crate::settings::Settings;
use crate::state::AppCore;
use crate::subscription;
use crate::vault::VaultPayload;

/// Generation counter for the debounced reconnect after a settings change:
/// only the newest scheduled rebuild runs, the older ones drop out.
static RECONNECT_GEN: AtomicUsize = AtomicUsize::new(0);

fn err(message: LString) -> String {
    message.to_json()
}

fn core_of(app: &AppHandle) -> Result<tauri::State<'_, AppCore>, String> {
    app.try_state::<AppCore>()
        .ok_or_else(|| err(l("برنامه هنوز آماده نیست", "The app is not ready yet")))
}

fn main_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    app.get_webview_window("main")
        .ok_or_else(|| err(l("پنجرهٔ برنامه پیدا نشد", "App window not found")))
}

/* ------------------------------------------------------------------- state */

#[tauri::command]
pub async fn get_state(app: AppHandle) -> Result<crate::models::AppState, String> {
    Ok(core_of(&app)?.snapshot_state())
}

#[tauri::command]
pub async fn app_info(app: AppHandle) -> Result<AppInfo, String> {
    let core = core_of(&app)?;
    let version = app.package_info().version.to_string();
    Ok(AppInfo {
        version,
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        electron: "—".into(),
        node: "—".into(),
        chrome: "—".into(),
        protection: "aes-256-gcm".into(),
        user_data: core.base_dir.to_string_lossy().into_owned(),
        logs_dir: core.base_dir.join("logs").to_string_lossy().into_owned(),
    })
}

/// Ask GitHub, apply the user's policy, publish the answer in app state.
///
/// Shared by the command and the launch check so both behave identically. The
/// policy itself lives in `crate::update`, the Rust mirror of
/// `src/shared/update.ts`: channel, skipped version, what is really newer, and
/// which published asset belongs to this operating system.
pub async fn perform_update_check(app: &AppHandle, announce: bool) -> Result<AppUpdateInfo, String> {
    let core = core_of(app)?;
    let current = app.package_info().version.to_string();
    let (channel, skipped, lang) = {
        let g = core.lock();
        (
            g.settings.update_channel.clone(),
            g.settings.update_skipped_version.clone(),
            g.settings.language.clone(),
        )
    };
    core.patch_state(|s| s.update.checking = true);
    let releases = crate::update::fetch_releases().await;
    let info = crate::update::decide(
        &releases,
        &current,
        &channel,
        skipped.as_deref(),
        &lang,
        std::env::consts::OS,
    );
    {
        let offered = if info.update_available { info.latest.clone() } else { None };
        let notes = info.notes.clone();
        let url = info.release_url.clone();
        let size = info.size_bytes;
        let published = info.published_at;
        let prerelease = info.prerelease;
        let checked_at = info.checked_at;
        core.patch_state(move |s| {
            s.update.checking = false;
            s.update.last_checked_at = Some(checked_at);
            s.update.available_version = offered;
            s.update.notes = notes;
            s.update.release_url = url;
            s.update.size_bytes = size;
            s.update.published_at = published;
            s.update.prerelease = prerelease;
        });
    }
    core.log(
        "info",
        "update",
        &format!(
            "check: current={} channel={} offered={}",
            current,
            info.channel,
            info.latest.clone().unwrap_or_else(|| "none".into())
        ),
    );
    // A background check has to announce itself, or the user never learns there
    // is something new; a check the user clicked is answered by its own toast.
    if announce && info.update_available {
        if let Some(version) = info.latest.clone() {
            core.toast(
                "info",
                l("نسخهٔ جدید پیدا شد", "Update found"),
                Some(l(
                    &format!("نسخهٔ {} منتشر شده؛ از صفحهٔ ریلیز گیت‌هاب دریافتش کنید.", version),
                    &format!("Version {} is out — get it from the GitHub release page.", version),
                )),
            );
        }
    }
    Ok(info)
}

#[tauri::command]
pub async fn app_check_update(app: AppHandle) -> Result<AppUpdateInfo, String> {
    perform_update_check(&app, false).await
}

/// The Rust edition has no self-installer — its packages come from GitHub
/// Releases — so an explicit download request answers honestly with «no» and
/// the UI points at the release page instead of pretending to fetch anything.
#[tauri::command]
pub async fn app_download_update(app: AppHandle) -> Result<bool, String> {
    if let Ok(core) = core_of(&app) {
        core.log(
            "info",
            "update",
            "download requested — the Rust edition installs updates from GitHub Releases",
        );
    }
    Ok(false)
}

#[tauri::command]
pub async fn app_install_update() -> Result<bool, String> {
    Ok(false)
}

#[tauri::command]
pub async fn app_is_admin() -> Result<bool, String> {
    Ok(false)
}

#[tauri::command]
pub async fn app_relaunch_elevated() -> Result<bool, String> {
    Ok(false)
}

#[tauri::command]
pub async fn app_exit(app: AppHandle) -> Result<bool, String> {
    app.exit(0);
    Ok(true)
}

/* ----------------------------------------------------------------- servers */

#[tauri::command]
pub async fn servers_list(app: AppHandle) -> Result<Vec<ServerView>, String> {
    Ok(core_of(&app)?.server_views(false))
}

#[tauri::command]
pub async fn servers_reveal(app: AppHandle, id: String) -> Result<ServerView, String> {
    let core = core_of(&app)?;
    let view = {
        let g = core.lock();
        let pinned = g.vault.pinned.contains(&id);
        g.vault.servers.iter().find(|s| s.id == id).map(|s| to_server_view(s, true, pinned))
    };
    match view {
        Some(view) => {
            core.log("info", "servers", "user revealed sensitive fields for one server");
            Ok(view)
        }
        None => Err(err(l("سرور پیدا نشد", "Server not found"))),
    }
}

#[tauri::command]
pub async fn servers_select(app: AppHandle, id: String) -> Result<String, String> {
    let core = core_of(&app)?;
    let found = {
        let mut g = core.lock();
        let found = g.vault.servers.iter().any(|s| s.id == id);
        if found {
            g.vault.selected_server_id = Some(id.clone());
            g.state.selected_server_id = Some(id.clone());
        }
        found
    };
    if !found {
        return Err(err(l("سرور پیدا نشد", "Server not found")));
    }
    core.save_vault();
    core.emit_state();
    Ok(id)
}

#[tauri::command]
pub async fn servers_remove(app: AppHandle, id: String) -> Result<usize, String> {
    let core = core_of(&app)?;
    // Parity with Electron: removing the active server disconnects first.
    let drop_active = {
        let g = core.lock();
        g.runner.is_some() && g.active_server_id.as_deref() == Some(id.as_str())
    };
    if drop_active {
        manager::do_disconnect(&app, "server-removed").await;
    }
    let remaining = {
        let mut g = core.lock();
        g.vault.servers.retain(|s| s.id != id);
        if g.vault.selected_server_id.as_deref() == Some(id.as_str()) {
            g.vault.selected_server_id =
                g.vault.servers.iter().find(|s| s.supported).map(|s| s.id.clone());
            g.state.selected_server_id = g.vault.selected_server_id.clone();
        }
        g.vault.servers.len()
    };
    core.save_vault();
    core.sync_subscriptions();
    core.bump_servers();
    Ok(remaining)
}

#[tauri::command]
pub async fn servers_clear(app: AppHandle) -> Result<bool, String> {
    let core = core_of(&app)?;
    if core.is_connected() {
        manager::do_disconnect(&app, "servers-cleared").await;
    }
    {
        let mut g = core.lock();
        g.vault.servers.clear();
        g.vault.selected_server_id = None;
        g.state.selected_server_id = None;
    }
    core.save_vault();
    core.sync_subscriptions();
    core.bump_servers();
    Ok(true)
}

#[tauri::command]
pub async fn servers_pin(app: AppHandle, id: String) -> Result<Vec<String>, String> {
    let core = core_of(&app)?;
    let pinned = {
        let mut g = core.lock();
        if g.vault.pinned.contains(&id) {
            g.vault.pinned.retain(|entry| entry != &id);
        } else {
            g.vault.pinned.push(id.clone());
        }
        g.vault.pinned.clone()
    };
    core.save_vault();
    core.log(
        "info",
        "servers",
        &format!("server pin toggled ({})", if pinned.contains(&id) { "pinned" } else { "unpinned" }),
    );
    core.bump_servers();
    Ok(pinned)
}

#[tauri::command]
pub async fn servers_test(app: AppHandle, id: String) -> Result<Option<u64>, String> {
    Ok(manager::test_server(&app, &id).await)
}

#[tauri::command]
pub async fn servers_test_all(app: AppHandle) -> Result<u64, String> {
    Ok(manager::test_all(&app).await)
}

#[tauri::command]
pub async fn servers_latency(app: AppHandle) -> Result<HashMap<String, Option<u64>>, String> {
    let core = core_of(&app)?;
    let map = {
        let g = core.lock();
        g.vault.servers.iter().map(|s| (s.id.clone(), s.latency_ms)).collect()
    };
    Ok(map)
}

#[tauri::command]
pub async fn clipboard_write_link(app: AppHandle, server_id: String) -> Result<bool, String> {
    let core = core_of(&app)?;
    let raw = {
        let g = core.lock();
        g.vault.servers.iter().find(|s| s.id == server_id).and_then(|s| s.raw.clone())
    };
    let Some(raw) = raw else {
        return Err(err(l(
            "لینک این کانفیگ در دسترس نیست",
            "The link for this config is unavailable",
        )));
    };
    app.clipboard()
        .write_text(raw)
        .map_err(|e| err(lt(&format!("کپی در کلیپ‌بورد ناموفق: {}", e), &format!("Clipboard write failed: {}", e), &format!("Panoya kopyalanamadı: {}", e))))?;
    core.log("info", "clipboard", "a config link was copied to the clipboard (contents not logged)");
    Ok(true)
}

#[tauri::command]
pub async fn panic_disconnect(app: AppHandle) -> Result<bool, String> {
    Ok(manager::do_panic(&app).await)
}

/* ------------------------------------------------------------ subscription */

#[tauri::command]
pub async fn subscription_save(app: AppHandle, url: String) -> Result<FetchReport, String> {
    let core = core_of(&app)?;
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err(err(l("لینک اشتراک خالی است", "Subscription URL is empty")));
    }
    let parsed = ::url::Url::parse(trimmed).map_err(|_| {
        err(l(
            "لینک اشتراک معتبر نیست (باید با http:// یا https:// شروع شود)",
            "Invalid subscription URL (must start with http:// or https://)",
        ))
    })?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(err(l(
            "فقط لینک‌های http و https پشتیبانی می‌شوند",
            "Only http and https links are supported",
        )));
    }
    let id = subscription::subscription_id_for(trimmed);
    {
        let mut g = core.lock();
        if !g.vault.subscriptions.iter().any(|entry| entry.id == id) {
            g.vault.subscriptions.push(StoredSubscription {
                id: id.clone(),
                url: trimmed.to_string(),
                name: None,
                userinfo: None,
                updated_at: None,
                last_error: None,
                file_path: None,
                password: None,
            });
        }
    }
    core.save_vault();
    core.sync_subscriptions();
    subscription::refresh_one(&app, &id).await.map_err(err)
}

#[tauri::command]
pub async fn subscription_refresh(
    app: AppHandle,
    id: Option<String>,
) -> Result<Vec<FetchReport>, String> {
    let core = core_of(&app)?;
    let targets: Vec<String> = {
        let g = core.lock();
        match &id {
            Some(id) => g.vault.subscriptions.iter().filter(|s| &s.id == id).map(|s| s.id.clone()).collect(),
            None => g.vault.subscriptions.iter().map(|s| s.id.clone()).collect(),
        }
    };
    if targets.is_empty() {
        return Err(err(l("ابتدا یک اشتراک اضافه کنید", "Add a subscription first")));
    }
    let mut reports: Vec<FetchReport> = Vec::new();
    let mut first_error: Option<LString> = None;
    for target in targets {
        match subscription::refresh_one(&app, &target).await {
            Ok(report) => reports.push(report),
            Err(message) => {
                if first_error.is_none() {
                    first_error = Some(message);
                }
            }
        }
    }
    if let Some(message) = first_error {
        if id.is_some() || reports.is_empty() {
            return Err(err(message));
        }
    }
    Ok(reports)
}

#[tauri::command]
pub async fn subscription_remove(app: AppHandle, id: String) -> Result<bool, String> {
    let core = core_of(&app)?;
    let owned_active = {
        let g = core.lock();
        let active = g.state.active_server_id.clone();
        g.runner.is_some()
            && active
                .as_ref()
                .map(|active_id| {
                    g.vault
                        .servers
                        .iter()
                        .any(|s| &s.id == active_id && s.subscription_id.as_deref() == Some(id.as_str()))
                })
                .unwrap_or(false)
    };
    if owned_active {
        manager::do_disconnect(&app, "subscription-removed").await;
    }
    let owned_count = {
        let mut g = core.lock();
        let owned = g.vault.servers.iter().filter(|s| s.subscription_id.as_deref() == Some(id.as_str())).count();
        let remaining: Vec<ServerConfig> = g
            .vault
            .servers
            .iter()
            .filter(|s| s.subscription_id.as_deref() != Some(id.as_str()))
            .cloned()
            .collect();
        g.vault.subscriptions.retain(|entry| entry.id != id);
        let selected_ok = g
            .vault
            .selected_server_id
            .as_ref()
            .map(|sel| remaining.iter().any(|s| &s.id == sel))
            .unwrap_or(false);
        if !selected_ok {
            g.vault.selected_server_id = remaining.iter().find(|s| s.supported).map(|s| s.id.clone());
        }
        g.vault.servers = remaining;
        g.state.selected_server_id = g.vault.selected_server_id.clone();
        owned
    };
    core.save_vault();
    core.sync_subscriptions();
    core.bump_servers();
    core.log("info", "subscription", &format!("subscription removed with {} configs", owned_count));
    Ok(true)
}

#[tauri::command]
pub async fn subscription_reveal(app: AppHandle, id: String) -> Result<Option<String>, String> {
    let core = core_of(&app)?;
    let value = {
        let g = core.lock();
        g.vault
            .subscriptions
            .iter()
            .find(|entry| entry.id == id)
            .map(|entry| entry.file_path.clone().unwrap_or_else(|| entry.url.clone()))
    };
    core.log("info", "subscription", "user revealed a stored subscription source (value not logged)");
    Ok(value)
}

#[tauri::command]
pub async fn subscription_clear(app: AppHandle) -> Result<bool, String> {
    let core = core_of(&app)?;
    if core.is_connected() {
        manager::do_disconnect(&app, "subscription-cleared").await;
    }
    {
        let mut g = core.lock();
        g.vault = VaultPayload::default();
        g.state.selected_server_id = None;
        g.state.active_server_id = None;
        g.state.active_subscription_id = None;
        g.state.active_server_name = None;
        g.state.active_server_address_masked = None;
    }
    crate::vault::wipe(&core.base_dir);
    core.sync_subscriptions();
    core.bump_servers();
    core.log("info", "vault", "vault wiped by user request");
    Ok(true)
}

#[tauri::command]
pub async fn subscription_import_file(
    app: AppHandle,
    file_path: Option<String>,
    password: Option<String>,
) -> Result<FetchReport, String> {
    let path = match file_path {
        Some(path) => path,
        None => {
            // Native picker (tauri-plugin-dialog); cancelled → empty report.
            // The OS draws this dialog, so it needs a plain string in the
            // language the user picked.
            let lang = app
                .try_state::<AppCore>()
                .map(|core| core.lock().settings.language.clone())
                .unwrap_or_else(|| "fa".to_string());
            let title =
                crate::l10n::pick(&l("انتخاب فایل کانفیگ", "Choose a config file"), &lang);
            let (tx, rx) = tokio::sync::oneshot::channel();
            app.dialog()
                .file()
                .set_title(title)
                .add_filter("Config / archive", &["txt", "text", "conf", "json", "sub", "zip"])
                .pick_file(move |picked| {
                    let _ = tx.send(picked);
                });
            match rx.await {
                Ok(Some(path)) => path.to_string(),
                _ => {
                    return Ok(FetchReport {
                        ok: false,
                        total: 0,
                        supported: 0,
                        merged: 0,
                        error: None,
                        warnings: Vec::new(),
                        subscription_id: None,
                        title: None,
                        userinfo: None,
                        need_password: false,
                        wrong_password: false,
                        file_path: None,
                    })
                }
            }
        }
    };
    crate::subscription::refresh_file_subscription(&app, &path, password.as_deref())
        .await
        .map_err(err)
}

#[tauri::command]
pub async fn speed_test(app: AppHandle) -> Result<SpeedResult, String> {
    let core = core_of(&app)?;
    if !core.is_connected() {
        return Err(err(l(
            "برای تست سرعت ابتدا متصل شوید",
            "Connect first to run a speed test",
        )));
    }
    let http_port = { core.lock().state.http_port };
    // Adaptive, speedtest.net-style: probe → ladder size → parallel streams,
    // steady-state rate. Bases in order: our own site, Cloudflare, tele2.
    let outcome = crate::net::run_speed_test("127.0.0.1", http_port).await;
    if outcome.ok && outcome.ms > 0 {
        core.record_speed(outcome.mbps, outcome.ms);
        return Ok(SpeedResult {
            mbps: outcome.mbps,
            bytes: outcome.bytes,
            ms: outcome.ms,
            size_mb: outcome.size_mb,
            streams: outcome.streams as u8,
        });
    }
    Err(err(l(
        "تست سرعت ناموفق بود؛ سرورهای اندازه‌گیری در دسترس نیستند",
        "Speed test failed — measurement servers are unreachable",
    )))
}

/* -------------------------------------------------------------- connection */

#[tauri::command]
pub async fn connect(app: AppHandle, server_id: Option<String>) -> Result<String, String> {
    manager::do_connect(&app, server_id).await.map_err(err)
}

#[tauri::command]
pub async fn disconnect(app: AppHandle) -> Result<String, String> {
    Ok(manager::do_disconnect(&app, "user").await)
}

/* ------------------------------------------------------------------ stats */

#[tauri::command]
pub async fn stats_get(app: AppHandle) -> Result<crate::models::StatsPayload, String> {
    let core = core_of(&app)?;
    // Bind first: a MutexGuard in the tail expression would outlive `core`.
    let stats = core.lock().vault.stats.clone();
    Ok(stats)
}

#[tauri::command]
pub async fn stats_clear(app: AppHandle) -> Result<crate::models::StatsPayload, String> {
    let core = core_of(&app)?;
    {
        let mut g = core.lock();
        g.vault.stats = crate::models::StatsPayload::default();
    }
    core.save_vault();
    core.log("info", "stats", "usage statistics cleared");
    Ok(crate::models::StatsPayload::default())
}

/* ---------------------------------------------------------------- settings */

#[tauri::command]
pub async fn settings_get(app: AppHandle) -> Result<Settings, String> {
    Ok(core_of(&app)?.lock().settings.clone())
}

#[tauri::command]
pub async fn settings_set(app: AppHandle, patch: serde_json::Value) -> Result<Settings, String> {
    let core = core_of(&app)?;
    // What the running core was started with, so a change can be spotted.
    let (previous_socks, previous_http, previous_proxy, previous_theme) = {
        let g = core.lock();
        (
            g.settings.socks_port,
            g.settings.http_port,
            g.settings.apply_system_proxy,
            g.settings.theme.clone(),
        )
    };
    let next = {
        let mut g = core.lock();
        g.settings = crate::settings::merge_patch(&g.settings, patch);
        g.state.socks_port = g.settings.socks_port;
        g.state.http_port = g.settings.http_port;
        g.state.system_proxy_enabled = g.settings.apply_system_proxy;
        g.settings.clone()
    };
    core.save_settings_now();
    if next.theme != previous_theme {
        crate::chrome::apply(&app, &next.theme);
    }
    // Keep the OS autostart entry in sync with the setting.
    {
        use tauri_plugin_autostart::ManagerExt;
        let autolaunch = app.autolaunch();
        let result = if next.auto_start {
            autolaunch.enable()
        } else {
            autolaunch.disable()
        };
        if let Err(e) = result {
            core.log(
                "warn",
                "settings",
                &format!("autostart toggle failed: {}", e),
            );
        }
    }
    core.emit_state();
    manager::schedule_auto_refresh(&app);
    // Flipping the system-proxy switch while connected takes effect at once:
    // only the OS proxy setting changes, the running core stays as it is.
    if next.apply_system_proxy != previous_proxy && core.is_connected() {
        let base = core.base_dir.clone();
        let host = next.listen_address.clone();
        let port = next.http_port;
        let enable = next.apply_system_proxy;
        let app2 = app.clone();
        tauri::async_runtime::spawn(async move {
            let Some(core) = app2.try_state::<AppCore>() else {
                return;
            };
            if !core.is_connected() {
                return;
            }
            let outcome = tauri::async_runtime::spawn_blocking(move || {
                if enable {
                    crate::sysproxy::apply(&base, &host, port)
                } else {
                    crate::sysproxy::restore(&base)
                }
            })
            .await;
            match outcome {
                Ok(Ok(())) => {
                    core.patch_state(|s| s.system_proxy_applied = enable);
                    core.lock().sysproxy_applied = enable;
                    core.log(
                        "info",
                        "proxy",
                        if enable {
                            "system proxy applied after the live toggle"
                        } else {
                            "system proxy released after the live toggle"
                        },
                    );
                }
                Ok(Err(message)) => {
                    core.log("warn", "proxy", "system proxy toggle failed");
                    core.toast("warning", message, None);
                }
                Err(join_error) => {
                    core.log(
                        "warn",
                        "proxy",
                        &format!("system proxy task failed: {}", join_error),
                    );
                }
            }
        });
    }
    // Moving the local SOCKS/HTTP ports while connected must rebuild the
    // tunnel: the running core keeps the ports it started with, so the UI
    // would otherwise advertise ports nothing answers on.
    let ports_changed = next.socks_port != previous_socks || next.http_port != previous_http;
    let connected = core.lock().state.connection == "connected";
    if ports_changed && connected {
        core.log(
            "info",
            "settings",
            "local ports changed while connected — reconnecting",
        );
        schedule_reconnect(&app, "ports-changed");
    }
    core.log("info", "settings", "settings updated");
    Ok(next)
}

/// Event the UI listens for when the *tray* asks to apply a profile that would
/// rebuild a live tunnel: the window has to be the one that confirms it.
pub const PROFILE_CONFIRM_EVENT: &str = "naxlo-profile-confirm";

/// Rebuild the tunnel after a change the running core cannot pick up live
/// (local ports, routing, mux). Debounced, because the port fields patch the
/// settings on every keystroke and each rebuild costs a full cycle.
fn schedule_reconnect(app: &AppHandle, reason: &'static str) {
    let generation = RECONNECT_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(900)).await;
        if RECONNECT_GEN.load(Ordering::SeqCst) != generation {
            return;
        }
        let Some(core) = handle.try_state::<AppCore>() else {
            return;
        };
        if core.lock().state.connection != "connected" {
            return;
        }
        manager::do_disconnect(&handle, reason).await;
        if let Err(message) = manager::do_connect(&handle, None).await {
            core.log(
                "warn",
                "settings",
                &format!("reconnect after {} failed: {}", reason, message.en),
            );
        }
    });
}

/* -------------------------------------------------------------- profiles */

#[tauri::command]
pub async fn profiles_list(app: AppHandle) -> Result<ProfileList, String> {
    Ok(core_of(&app)?.lock().profiles.clone())
}

#[tauri::command]
pub async fn profiles_capture(
    app: AppHandle,
    input: ProfileCapture,
) -> Result<Profile, String> {
    let core = core_of(&app)?;
    let profile = {
        let mut g = core.lock();
        if g.profiles.profiles.len() >= crate::profiles::MAX_PROFILES {
            return Err(err(lt(
                "به سقف تعداد پروفایل‌ها رسیده‌ایم؛ اول یکی را پاک کن.",
                "The profile limit has been reached — remove one first.",
                "Profil sınırına ulaşıldı — önce birini silin.",
            )));
        }
        let all_ids: Vec<String> = g.vault.servers.iter().map(|s| s.id.clone()).collect();
        let captured = crate::profiles::capture(
            &g.settings,
            &input,
            &all_ids,
            &g.vault.pinned,
            g.vault.selected_server_id.as_deref(),
        );
        crate::profiles::append(&mut g.profiles, captured.clone());
        g.profiles.active_id = Some(captured.id.clone());
        crate::profiles::sanitise(&mut g.profiles);
        captured
    };
    core.save_profiles_now();
    core.log("info", "profiles", &format!("profile captured ({})", profile.id));
    crate::tray::refresh(&app);
    Ok(profile)
}

#[tauri::command]
pub async fn profiles_rename(app: AppHandle, id: String, name: LString) -> Result<Profile, String> {
    let core = core_of(&app)?;
    let renamed = {
        let mut g = core.lock();
        let Some(target) = g.profiles.profiles.iter_mut().find(|p| p.id == id) else {
            return Err(err(lt(
                "پروفایل پیدا نشد",
                "Profile not found",
                "Profil bulunamadı",
            )));
        };
        target.name = crate::profiles::clamp_name(&name);
        target.updated_at = crate::util::now_ms();
        target.clone()
    };
    core.save_profiles_now();
    crate::tray::refresh(&app);
    Ok(renamed)
}

/// Move a profile one slot up (-1) or down (+1). The list order is what the tray
/// submenu and Ctrl+Shift+1..9 read, so this reassigns the shortcuts.
#[tauri::command]
pub async fn profiles_move(app: AppHandle, id: String, direction: i32) -> Result<ProfileList, String> {
    let core = core_of(&app)?;
    let list = {
        let mut g = core.lock();
        if !crate::profiles::reorder(&mut g.profiles, &id, if direction < 0 { -1 } else { 1 }) {
            return Err(err(lt(
                "جابه‌جایی ممکن نیست",
                "That profile cannot move further",
                "Profil daha fazla taşınamaz",
            )));
        }
        g.profiles.clone()
    };
    core.save_profiles_now();
    crate::tray::refresh(&app);
    Ok(list)
}

#[tauri::command]
pub async fn profiles_remove(app: AppHandle, id: String) -> Result<bool, String> {
    let core = core_of(&app)?;
    let removed = {
        let mut g = core.lock();
        let before = g.profiles.profiles.len();
        g.profiles.profiles.retain(|profile| profile.id != id);
        if g.profiles.profiles.len() == before {
            false
        } else {
            // Dropping the applied profile leaves the app unmanaged rather than
            // pointing at a snapshot that no longer exists.
            if g.profiles.active_id.as_deref() == Some(id.as_str()) {
                g.profiles.active_id = None;
            }
            true
        }
    };
    if removed {
        core.save_profiles_now();
        core.log("info", "profiles", &format!("profile removed ({})", id));
        crate::tray::refresh(&app);
    }
    Ok(removed)
}

#[tauri::command]
pub async fn profiles_apply(
    app: AppHandle,
    id: String,
    force: bool,
) -> Result<ProfileApplyReport, String> {
    apply_profile(&app, &id, force, "ui").await
}

/// Apply a profile — shared by the command above and the tray submenu.
///
/// The captured servers are reconciled against the vault first, so a profile
/// whose server was deleted still connects (with its next surviving member).
/// The settings then go through `settings_set`, i.e. exactly the validation and
/// reconciliation a manual change gets.
pub async fn apply_profile(
    app: &AppHandle,
    id: &str,
    force: bool,
    source: &str,
) -> Result<ProfileApplyReport, String> {
    let core = core_of(app)?;
    let (profile, current) = {
        let g = core.lock();
        let Some(profile) = g.profiles.profiles.iter().find(|p| p.id == id).cloned() else {
            return Err(err(lt(
                "پروفایل پیدا نشد",
                "Profile not found",
                "Profil bulunamadı",
            )));
        };
        (profile, g.settings.clone())
    };

    let changes = crate::profiles::changes(&current, &profile);
    let rebuild = crate::profiles::needs_reconnect(&current, &profile);
    let connected = core.is_connected();

    if rebuild && connected && !force {
        if source == "tray" {
            // The tray has no UI of its own: bring the window forward and ask there.
            crate::tray::show_main_window(app);
            let request = serde_json::json!({ "id": profile.id, "changes": changes.clone() });
            let _ = app.emit(PROFILE_CONFIRM_EVENT, &request);
        }
        return Ok(ProfileApplyReport {
            applied: false,
            needs_confirm: true,
            changes,
            settings: None,
        });
    }

    let (kept, active) = {
        let g = core.lock();
        let all: Vec<String> = g.vault.servers.iter().map(|s| s.id.clone()).collect();
        crate::profiles::prune(&profile, &all)
    };
    if kept.len() < profile.server_ids.len() {
        core.log(
            "info",
            "profiles",
            &format!(
                "profile {} dropped {} server(s) that no longer exist",
                profile.id,
                profile.server_ids.len() - kept.len()
            ),
        );
    }
    let mut selection_changed = false;
    if let Some(active_id) = active {
        let mut g = core.lock();
        if g.vault.selected_server_id.as_deref() != Some(active_id.as_str()) {
            g.vault.selected_server_id = Some(active_id.clone());
            g.state.selected_server_id = Some(active_id);
            selection_changed = true;
        }
    }
    if selection_changed {
        core.save_vault();
        core.bump_servers();
    }

    let next = settings_set(app.clone(), crate::profiles::patch_of(&profile)).await?;
    if rebuild && connected {
        // Covers routing and mux too, which a plain settings edit leaves for the
        // next connect: a profile is an explicit "connect like this" action.
        core.log("info", "profiles", &format!("profile {} applied — rebuilding the tunnel", profile.id));
        schedule_reconnect(app, "profile-applied");
    }

    {
        let now = crate::util::now_ms();
        let mut g = core.lock();
        g.profiles.active_id = Some(profile.id.clone());
        if let Some(target) = g.profiles.profiles.iter_mut().find(|p| p.id == profile.id) {
            target.applied_at = Some(now);
        }
    }
    core.save_profiles_now();
    crate::tray::refresh(app);
    core.toast(
        "success",
        lt("پروفایل اعمال شد", "Profile applied", "Profil uygulandı"),
        Some(profile.name.clone()),
    );
    Ok(ProfileApplyReport {
        applied: true,
        needs_confirm: false,
        changes,
        settings: Some(next),
    })
}

/* -------------------------------------------------------------------- core */

#[tauri::command]
pub async fn core_ensure(app: AppHandle) -> Result<CoreStatus, String> {
    let core = core_of(&app)?;
    manager::ensure_core(&app).await.map_err(err)?;
    Ok(core.snapshot_state().core)
}

#[tauri::command]
pub async fn core_pick(app: AppHandle) -> Result<CoreStatus, String> {
    let core = core_of(&app)?;
    let lang = core.lock().settings.language.clone();
    let title = crate::l10n::pick(&l("انتخاب فایل اجرایی Xray", "Choose the Xray executable"), &lang);
    let (tx, rx) = tokio::sync::oneshot::channel();
    // No extension filter: core binaries are `xray.exe` on Windows but often
    // extension-less executables on Linux/macOS.
    app.dialog()
        .file()
        .set_title(title)
        .pick_file(move |picked| {
            let _ = tx.send(picked);
        });
    let picked = rx
        .await
        .map_err(|_| err(l("گفت‌وگو ناموفق بود", "The dialog failed")))?;
    let Some(path_buf) = picked else {
        return Ok(core.snapshot_state().core);
    };
    let path = path_buf.to_string();
    if crate::xray_core::read_version(std::path::Path::new(&path)).is_none() {
        return Err(err(l(
            "فایل انتخاب‌شده یک هستهٔ Xray معتبر نیست",
            "The selected file is not a valid Xray core",
        )));
    }
    {
        let mut g = core.lock();
        g.settings.core_path = Some(path.clone());
    }
    core.save_settings_now();
    crate::manager::ensure_core(&app).await.map_err(err)?;
    core.log("info", "core", &format!("custom core registered: {}", path));
    Ok(core.snapshot_state().core)
}

#[tauri::command]
pub async fn core_check_update(app: AppHandle) -> Result<CoreUpdateInfo, String> {
    let core = core_of(&app)?;
    let current = {
        let g = core.lock();
        g.core_loc
            .as_ref()
            .and_then(|loc| loc.version.clone())
            .or_else(|| g.state.core.version.clone())
    };
    let latest = crate::xray_core::latest_release_tag()
        .await
        .map(|tag| tag.trim_start_matches('v').to_string());
    let update_available = current.is_some() && latest.is_some() && current != latest;
    Ok(CoreUpdateInfo { current, latest, update_available })
}

/* -------------------------------------------------------------------- logs */

#[tauri::command]
pub async fn logs_get(app: AppHandle) -> Result<Vec<LogEntry>, String> {
    Ok(core_of(&app)?.logs_snapshot())
}

#[tauri::command]
pub async fn logs_clear(app: AppHandle) -> Result<bool, String> {
    core_of(&app)?.clear_logs();
    Ok(true)
}

/* ------------------------------------------------------------------ window */

#[tauri::command]
pub async fn window_minimize(app: AppHandle) -> Result<bool, String> {
    main_window(&app)?
        .minimize()
        .map_err(|e| err(lt(&format!("کمینه‌کردن پنجره ناموفق: {}", e), "Failed to minimize the window", "Pencere simge durumuna alınamadı")))?;
    Ok(true)
}

#[tauri::command]
pub async fn window_toggle_maximize(app: AppHandle) -> Result<bool, String> {
    let win = main_window(&app)?;
    if win.is_maximized().unwrap_or(false) {
        let _ = win.unmaximize();
    } else {
        let _ = win.maximize();
    }
    Ok(win.is_maximized().unwrap_or(false))
}

#[tauri::command]
pub async fn window_close(app: AppHandle) -> Result<bool, String> {
    // Routes through CloseRequested → guarded_close (exit-warning dialog).
    main_window(&app)?
        .close()
        .map_err(|_| err(l("بستن پنجره ناموفق بود", "Failed to close the window")))?;
    Ok(true)
}

/* ------------------------------------------------------------------- shell */

const ALLOWED_EXTERNAL: [&str; 6] = [
    "github.com/Manixpcshot/Naxlo-tun",
    "github.com/XTLS/Xray-core",
    "github.com/rastikerdar/vazirmatn",
    "xray.org.cn",
    "electronjs.org",
    "react.dev",
];

fn is_allowed_external_url(raw: &str) -> bool {
    let Ok(parsed) = ::url::Url::parse(raw) else { return false };
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return false;
    }
    let host = parsed.host_str().unwrap_or("").trim_start_matches("www.");
    let target = format!("{}{}", host, parsed.path());
    ALLOWED_EXTERNAL.iter().any(|allowed| target.starts_with(allowed))
}

#[tauri::command]
pub async fn shell_open(app: AppHandle, url: String) -> Result<bool, String> {
    if !is_allowed_external_url(&url) {
        if let Ok(core) = core_of(&app) {
            core.log("warn", "shell", "blocked external link request");
        }
        return Err(err(l(
            "باز کردن این آدرس مجاز نیست",
            "Opening this address is not allowed",
        )));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(&url).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(&url).spawn();
    }
    Ok(true)
}
