//! Settings persistence — mirrors `src/main/lib/settings.ts`.
//! Values are non-secret; anything identifying lives in the encrypted vault.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub socks_port: u16,
    pub http_port: u16,
    pub listen_address: String,
    pub apply_system_proxy: bool,
    /// The Rust edition always runs in proxy mode; the field is kept for shape parity.
    pub connection_mode: String,
    pub route_mode: String,
    pub block_ads: bool,
    pub mux_enabled: bool,
    pub mux_concurrency: u32,
    pub allow_insecure: bool,
    pub test_url: String,
    pub auto_start: bool,
    pub auto_update: bool,
    /// Which releases a check may offer — `stable` or `beta`.
    pub update_channel: String,
    pub update_auto_download: bool,
    pub update_auto_install: bool,
    /// A version the user dismissed; it is not offered again.
    pub update_skipped_version: Option<String>,
    pub auto_refresh_minutes: u32,
    pub auto_connect_last: bool,
    pub minimize_to_tray: bool,
    pub auto_failover: bool,
    pub log_level: String,
    pub accent: String,
    /// One of `THEME_IDS` — `dark` (the signature near-black look) by default.
    pub theme: String,
    pub reduce_motion: bool,
    pub core_path: Option<String>,
    pub xray_log_level: String,
    pub language: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            socks_port: 10808,
            http_port: 10809,
            listen_address: "127.0.0.1".into(),
            apply_system_proxy: true,
            connection_mode: "proxy".into(),
            route_mode: "all-proxy".into(),
            block_ads: false,
            mux_enabled: false,
            mux_concurrency: 8,
            allow_insecure: false,
            test_url: "https://www.gstatic.com/generate_204".into(),
            auto_start: false,
            auto_update: true,
            update_channel: "stable".into(),
            update_auto_download: true,
            update_auto_install: true,
            update_skipped_version: None,
            auto_refresh_minutes: 0,
            auto_connect_last: false,
            minimize_to_tray: true,
            auto_failover: true,
            log_level: "info".into(),
            accent: "cyan".into(),
            theme: "dark".into(),
            reduce_motion: false,
            core_path: None,
            xray_log_level: "warning".into(),
            language: "fa".into(),
        }
    }
}

/// The ten palettes the UI ships, mirroring `src/shared/themes.ts`. Seven are
/// dark surfaces and three are light; the accent stays an independent choice.
pub const THEME_IDS: [&str; 16] = [
    "dark", "midnight", "graphite", "noir", "forest", "ember", "plum", "light", "paper", "frost",
    "skyline", "aurora", "damavand", "dune", "caspian", "hyrcanian",
];

/// Unknown ids (a settings file from a newer build, or a hand edit) fall back to
/// the signature dark palette instead of leaving the window unstyled.
pub fn clamp_theme(theme: &str) -> &'static str {
    for id in THEME_IDS.iter() {
        if *id == theme {
            return *id;
        }
    }
    "dark"
}

/// A local inbound port: below the privileged range Xray cannot bind it on
/// Linux/macOS without root, and 0 would mean "pick a random one". Mirrors
/// `PORT_MIN`/`PORT_MAX` in `src/shared/settings.ts`.
pub const PORT_MIN: u16 = 1024;
pub const PORT_MAX: u16 = 65535;

pub fn clamp_port(value: u16, fallback: u16) -> u16 {
    if value < PORT_MIN {
        fallback
    } else {
        value
    }
}

/// First entry of `allowed` that equals `value`, otherwise `fallback`.
fn clamp_choice<'a>(value: &'a str, allowed: &[&str], fallback: &'static str) -> &'a str {
    for option in allowed.iter() {
        if *option == value {
            return value;
        }
    }
    fallback
}

/// The channels a check may honour — mirrors `UPDATE_CHANNELS` in
/// `src/shared/update.ts`.
pub const UPDATE_CHANNELS: [&str; 2] = ["stable", "beta"];

/// A version worth remembering as "skipped": `1.20.4`, `v1.20.4` or
/// `1.21.0-beta.1`. Anything else (a hand-edited file, a stray word) is dropped
/// rather than stored, because a nonsense skip would silence every future
/// check. Mirrors `versionText` in `src/shared/settings.ts`.
pub fn clamp_version_text(value: Option<&str>) -> Option<String> {
    let text = value?.trim();
    let body = text.strip_prefix('v').or_else(|| text.strip_prefix('V')).unwrap_or(text);
    let (core, suffix) = match body.split_once('-') {
        Some((core, suffix)) => (core, Some(suffix)),
        None => (body, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    if parts.len() != 3 || parts.iter().any(|part| part.is_empty() || !part.chars().all(|c| c.is_ascii_digit())) {
        return None;
    }
    if let Some(suffix) = suffix {
        if suffix.is_empty()
            || !suffix
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        {
            return None;
        }
    }
    Some(body.to_string())
}

/// Both inbounds on one port makes Xray exit with an opaque bind error.
pub fn ports_collide(settings: &Settings) -> bool {
    settings.socks_port == settings.http_port
}

///
/// Normalise every constrained field after a load or a patch, so a hand-edited
/// `settings.json` cannot point the core at an unusable port, leave the webview
/// with an accent block that does not exist, or hand `l10n::pick` a language it
/// has no column for. `src/shared/settings.ts` applies the same rules for the
/// Electron edition.
fn sanitise(settings: &mut Settings) {
    let defaults = Settings::default();
    settings.theme = clamp_theme(&settings.theme).to_string();
    settings.socks_port = clamp_port(settings.socks_port, defaults.socks_port);
    settings.http_port = clamp_port(settings.http_port, defaults.http_port);
    // The lists below mirror `ACCENT_IDS`, `Lang`, `ConnectionMode`,
    // `RouteMode`, `LogLevel` and `XrayLogLevel` in `src/shared/types.ts`.
    settings.accent = clamp_choice(
        &settings.accent,
        &["cyan", "violet", "emerald", "amber", "rose"],
        "cyan",
    )
    .to_string();
    settings.language = clamp_choice(&settings.language, &["fa", "en", "tr"], "fa").to_string();
    settings.connection_mode =
        clamp_choice(&settings.connection_mode, &["proxy", "tun"], "proxy").to_string();
    settings.route_mode = clamp_choice(
        &settings.route_mode,
        &["all-proxy", "iran-direct", "lan-direct"],
        "all-proxy",
    )
    .to_string();
    settings.log_level = clamp_choice(
        &settings.log_level,
        &["error", "warn", "info", "debug"],
        "info",
    )
    .to_string();
    settings.xray_log_level =
        clamp_choice(&settings.xray_log_level, &["none", "error", "warning"], "warning")
            .to_string();
    settings.update_channel = clamp_choice(&settings.update_channel, &UPDATE_CHANNELS, "stable").to_string();
    // A nonsense skip would silence every future check, so it never survives a
    // load or a patch.
    let skipped = clamp_version_text(settings.update_skipped_version.as_deref());
    settings.update_skipped_version = skipped;
    if settings.listen_address.trim().is_empty() {
        settings.listen_address = defaults.listen_address.clone();
    }
    if settings.test_url.trim().is_empty() {
        settings.test_url = defaults.test_url.clone();
    }
    if settings.mux_concurrency < 1 || settings.mux_concurrency > 32 {
        settings.mux_concurrency = defaults.mux_concurrency;
    }
    if settings.auto_refresh_minutes > 1440 {
        settings.auto_refresh_minutes = defaults.auto_refresh_minutes;
    }
    if let Some(path) = settings.core_path.as_ref() {
        if path.trim().is_empty() {
            settings.core_path = None;
        }
    }
}

fn file(dir: &Path) -> std::path::PathBuf {
    dir.join("settings.json")
}

pub fn load(dir: &Path) -> Settings {
    match fs::read_to_string(file(dir)) {
        Ok(raw) => match serde_json::from_str::<serde_json::Value>(&raw) {
            Ok(value) => {
                let mut settings = serde_json::from_value::<Settings>(value).unwrap_or_default();
                sanitise(&mut settings);
                settings
            }
            Err(_) => Settings::default(),
        },
        Err(_) => {
            let mut settings = Settings::default();
            // First launch: follow the desktop language instead of assuming
            // Persian. On Linux/macOS the locale lives in LC_ALL/LC_MESSAGES/
            // LANG; Windows (the Electron edition's platform) sets neither, so
            // it keeps the Persian default.
            settings.language = crate::l10n::language_from_locale(&system_locale()).to_string();
            save(dir, &settings);
            settings
        }
    }
}

/// Best-effort desktop locale from the environment (no extra crate needed).
fn system_locale() -> String {
    for key in ["LC_ALL", "LC_MESSAGES", "LANG"] {
        if let Ok(value) = std::env::var(key) {
            let trimmed = value.trim();
            if !trimmed.is_empty() && trimmed != "C" && trimmed != "POSIX" {
                return trimmed.to_string();
            }
        }
    }
    String::new()
}

pub fn save(dir: &Path, settings: &Settings) {
    let _ = fs::create_dir_all(dir);
    let target = file(dir);
    let tmp = target.with_extension("json.tmp");
    let json = match serde_json::to_string_pretty(settings) {
        Ok(j) => j,
        Err(_) => return,
    };
    if fs::write(&tmp, json).is_err() {
        return;
    }
    set_owner_only(&tmp);
    let _ = fs::rename(&tmp, &target);
}

/// Merge a partial JSON patch into the current settings (unknown keys ignored).
pub fn merge_patch(current: &Settings, patch: serde_json::Value) -> Settings {
    let mut base = match serde_json::to_value(current) {
        Ok(v) => v,
        Err(_) => return current.clone(),
    };
    merge_json(&mut base, patch);
    let mut settings = serde_json::from_value::<Settings>(base).unwrap_or_else(|_| current.clone());
    sanitise(&mut settings);
    settings
}

fn merge_json(base: &mut serde_json::Value, patch: serde_json::Value) {
    match (base, patch) {
        (serde_json::Value::Object(base_map), serde_json::Value::Object(patch_map)) => {
            for (key, value) in patch_map {
                merge_json(base_map.entry(key).or_insert(serde_json::Value::Null), value);
            }
        }
        (base_slot, patch) => *base_slot = patch,
    }
}

pub fn set_owner_only(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_theme_is_the_signature_dark_palette() {
        assert_eq!(Settings::default().theme, "dark");
        assert_eq!(clamp_theme("dark"), "dark");
    }

    #[test]
    fn every_registered_theme_survives_the_clamp() {
        for id in THEME_IDS.iter() {
            assert_eq!(clamp_theme(id), *id, "{id} is a known theme");
        }
        // Ten colour palettes plus six photo themes; the smoke test asserts
        // the same number from the TypeScript registry, so the two clients
        // cannot drift apart about how many themes exist.
        assert_eq!(THEME_IDS.len(), 16);
    }

    #[test]
    fn unknown_themes_fall_back_to_dark() {
        assert_eq!(clamp_theme("solarized"), "dark");
        assert_eq!(clamp_theme(""), "dark");
        assert_eq!(clamp_theme("Dark"), "dark", "ids are case-sensitive");
    }

    #[test]
    fn sanitise_clamps_ports_and_enums() {
        let mut settings = Settings::default();
        settings.socks_port = 80;
        settings.http_port = 0;
        settings.accent = "hot-pink".into();
        settings.language = "de".into();
        settings.connection_mode = "carrier-pigeon".into();
        settings.route_mode = "".into();
        settings.log_level = "trace".into();
        settings.xray_log_level = "everything".into();
        settings.listen_address = "   ".into();
        settings.test_url = "".into();
        settings.mux_concurrency = 0;
        settings.auto_refresh_minutes = 999_999;
        settings.core_path = Some("  ".into());
        settings.update_channel = "nightly".into();
        settings.update_skipped_version = Some("V1.20.4".into());
        sanitise(&mut settings);

        let defaults = Settings::default();
        assert_eq!(settings.socks_port, defaults.socks_port);
        assert_eq!(settings.http_port, defaults.http_port);
        assert_eq!(settings.accent, "cyan");
        assert_eq!(settings.language, "fa");
        assert_eq!(settings.connection_mode, "proxy");
        assert_eq!(settings.route_mode, "all-proxy");
        assert_eq!(settings.log_level, "info");
        assert_eq!(settings.xray_log_level, "warning");
        assert_eq!(settings.listen_address, "127.0.0.1");
        assert_eq!(settings.test_url, defaults.test_url);
        assert_eq!(settings.mux_concurrency, defaults.mux_concurrency);
        assert_eq!(settings.auto_refresh_minutes, defaults.auto_refresh_minutes);
        assert_eq!(settings.core_path, None);
        assert_eq!(settings.update_channel, "stable", "an unknown channel falls back");
        assert_eq!(settings.update_skipped_version.as_deref(), Some("1.20.4"), "the leading v is dropped");
    }

    #[test]
    fn only_a_real_version_can_be_skipped() {
        assert_eq!(clamp_version_text(Some("1.20.4")).as_deref(), Some("1.20.4"));
        assert_eq!(clamp_version_text(Some("v1.20.4")).as_deref(), Some("1.20.4"));
        assert_eq!(clamp_version_text(Some("1.21.0-beta.1")).as_deref(), Some("1.21.0-beta.1"));
        assert_eq!(clamp_version_text(Some(" 1.20.4 ")).as_deref(), Some("1.20.4"));
        assert_eq!(clamp_version_text(Some("latest")), None);
        assert_eq!(clamp_version_text(Some("1.20")), None);
        assert_eq!(clamp_version_text(Some("1.20.4.7")), None);
        assert_eq!(clamp_version_text(Some("1.20.4-")), None);
        assert_eq!(clamp_version_text(Some("")), None);
        assert_eq!(clamp_version_text(None), None);
    }

    #[test]
    fn the_update_channels_match_the_shared_list() {
        assert_eq!(UPDATE_CHANNELS.len(), 2);
        assert_eq!(Settings::default().update_channel, "stable");
        assert!(Settings::default().update_auto_download);
        assert!(Settings::default().update_auto_install);
        assert_eq!(Settings::default().update_skipped_version, None);
    }

    #[test]
    fn a_usable_port_survives_and_a_collision_is_detected() {
        assert_eq!(clamp_port(1080, 10808), 1080);
        assert_eq!(clamp_port(65535, 10808), 65535);
        assert_eq!(clamp_port(1023, 10808), 10808);
        assert_eq!(clamp_port(0, 10809), 10809);

        let mut settings = Settings::default();
        assert!(!ports_collide(&settings), "10808 and 10809 are different");
        settings.http_port = settings.socks_port;
        assert!(ports_collide(&settings));
        // A patch that collides is stored as-is (the user may be mid-edit) but
        // connect() refuses to start the core with it.
        let patched = merge_patch(&Settings::default(), serde_json::json!({ "httpPort": 10808 }));
        assert_eq!(patched.http_port, 10808);
        assert!(ports_collide(&patched));
    }

    #[test]
    fn a_patch_cannot_store_an_unknown_theme() {
        let current = Settings::default();
        let patched = merge_patch(&current, serde_json::json!({ "theme": "hot-pink" }));
        assert_eq!(patched.theme, "dark");
        let patched = merge_patch(&current, serde_json::json!({ "theme": "noir" }));
        assert_eq!(patched.theme, "noir");
        // The rest of the patch still lands.
        let patched = merge_patch(&current, serde_json::json!({ "theme": "ember", "socksPort": 2080 }));
        assert_eq!(patched.theme, "ember");
        assert_eq!(patched.socks_port, 2080);
    }
}
