//! Connection profiles — mirrors `src/shared/profiles.ts` and
//! `src/main/lib/profiles.ts`.
//!
//! A profile is a named snapshot of the settings that decide *how* Naxlo
//! connects, optionally with the appearance and the servers it was captured
//! with. Nothing identifying is stored — server *ids* only — so the file can
//! live in plain JSON next to `settings.json`.
//!
//! Applying a profile goes through `settings::merge_patch`, i.e. exactly the
//! same validation a hand-typed change gets, so a stored profile can never
//! smuggle in an unusable port or an unknown theme.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::l10n::{l, LString};
use crate::settings::Settings;
use crate::util::{now_ms, rand_hex};

/// Twenty is plenty for "work / guest / test"; more becomes a list nobody reads.
pub const MAX_PROFILES: usize = 20;
pub const MAX_NAME_CHARS: usize = 40;
pub const MAX_SERVER_IDS: usize = 400;

/// Settings keys a profile owns, spelled as they cross the bridge (camelCase).
/// Everything else (language, auto-update, log level) is an app preference and
/// deliberately stays out of profiles.
pub const SETTING_KEYS: [&str; 12] = [
    "socksPort",
    "httpPort",
    "listenAddress",
    "applySystemProxy",
    "connectionMode",
    "routeMode",
    "blockAds",
    "muxEnabled",
    "muxConcurrency",
    "allowInsecure",
    "testUrl",
    "autoFailover",
];

/// Applied only when the profile's `appearance` flag is on.
pub const APPEARANCE_KEYS: [&str; 2] = ["theme", "accent"];

/// A change to any of these means the running tunnel no longer matches the
/// settings, so applying while connected has to rebuild it — and ask first.
pub const RECONNECT_KEYS: [&str; 9] = [
    "socksPort",
    "httpPort",
    "listenAddress",
    "connectionMode",
    "routeMode",
    "blockAds",
    "muxEnabled",
    "muxConcurrency",
    "allowInsecure",
];

fn default_true() -> bool {
    true
}

fn default_scope() -> String {
    "all".to_string()
}

fn fallback_name() -> LString {
    l("پروفایل", "Profile")
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    #[serde(default)]
    pub id: String,
    #[serde(default = "fallback_name")]
    pub name: LString,
    /// Whitelisted settings keys only — see `normalise`.
    #[serde(default)]
    pub settings: Map<String, Value>,
    #[serde(default)]
    pub server_ids: Vec<String>,
    #[serde(default)]
    pub active_server_id: Option<String>,
    #[serde(default = "default_true")]
    pub appearance: bool,
    /// Manual 1-based position. `0` means "never reordered", so a list written
    /// by an older build keeps its capture order until the first explicit move.
    #[serde(default)]
    pub order: i64,
    /// When the profile was last applied; `None` when it never was.
    #[serde(default)]
    pub applied_at: Option<i64>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProfileList {
    pub profiles: Vec<Profile>,
    pub active_id: Option<String>,
}

/// What the capture dialog sends: a name plus how much of the vault to claim.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileCapture {
    pub name: LString,
    #[serde(default = "default_true")]
    pub appearance: bool,
    #[serde(default = "default_scope")]
    pub server_scope: String,
}

/// Answer to an apply: either it happened, or the caller has to confirm first.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileApplyReport {
    pub applied: bool,
    pub needs_confirm: bool,
    /// Settings keys this profile actually changes.
    pub changes: Vec<String>,
    pub settings: Option<Settings>,
}

/* ------------------------------------------------------------------ names */

/// Collapse whitespace, clamp the length and fall back so a hand-edited file
/// cannot render an empty row. Mirrors `clampProfileName`.
pub fn clamp_name(name: &LString) -> LString {
    let clean = |value: &str| -> String {
        value
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(MAX_NAME_CHARS)
            .collect()
    };
    let fa = clean(&name.fa);
    let en = clean(&name.en);
    let tr = name.tr.as_deref().map(clean).filter(|value| !value.is_empty());
    if fa.is_empty() && en.is_empty() {
        return fallback_name();
    }
    let fallback = fallback_name();
    LString {
        fa: if fa.is_empty() { en.clone() } else { fa.clone() },
        en: if en.is_empty() { fa } else { en },
        tr: tr.or(fallback.tr),
    }
}

/// Fresh, collision-resistant id. Not secret, and never derived from one.
pub fn new_id(now: i64) -> String {
    format!("p_{:x}_{}", now.max(0), rand_hex(3))
}

/* ------------------------------------------------------------ normalising */

fn keep_known_keys(settings: &mut Map<String, Value>) {
    settings.retain(|key, _| {
        SETTING_KEYS.contains(&key.as_str()) || APPEARANCE_KEYS.contains(&key.as_str())
    });
}

fn normalise(profile: &mut Profile) {
    profile.name = clamp_name(&profile.name);
    keep_known_keys(&mut profile.settings);

    let mut ids: Vec<String> = Vec::new();
    for id in profile.server_ids.iter() {
        if id.trim().is_empty() || ids.iter().any(|seen| seen == id) {
            continue;
        }
        ids.push(id.clone());
        if ids.len() >= MAX_SERVER_IDS {
            break;
        }
    }
    profile.server_ids = ids;

    profile.active_server_id = profile.active_server_id.take().filter(|id| !id.trim().is_empty());
    // A profile without appearance keys has nothing to apply there.
    profile.appearance = profile.appearance
        && (profile.settings.contains_key("theme") || profile.settings.contains_key("accent"));
    if profile.order < 0 {
        profile.order = 0;
    }
    profile.applied_at = profile.applied_at.filter(|value| *value > 0);
    if profile.created_at <= 0 {
        profile.created_at = now_ms();
    }
    if profile.updated_at <= 0 {
        profile.updated_at = profile.created_at;
    }
}

/// The one order every surface reads: the tray submenu, the settings card and
/// the Ctrl+Shift+1..9 shortcuts all follow it, so it must be stable — a rename
/// or an apply never reshuffles the list, only an explicit move does. Manual
/// positions win; entries never reordered fall back to capture time.
/// Mirrors `sortProfiles`.
fn sort_in_place(profiles: &mut Vec<Profile>) {
    profiles.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.created_at.cmp(&b.created_at))
            .then_with(|| a.id.cmp(&b.id))
    });
}

/// Add a freshly captured profile at the *end* of the list, and make the order
/// explicit once the user has arranged it by hand: a new profile starts at
/// `order: 0` ("never reordered"), which in a numbered list would sort it above
/// all of them and silently steal Ctrl+Shift+1. Mirrors `appendProfile`.
pub fn append(list: &mut ProfileList, mut profile: Profile) {
    sort_in_place(&mut list.profiles);
    let last = list.profiles.iter().map(|entry| entry.order).max().unwrap_or(0);
    profile.order = if last > 0 { last + 1 } else { 0 };
    list.profiles.push(profile);
    if last > 0 {
        sort_in_place(&mut list.profiles);
        for (index, entry) in list.profiles.iter_mut().enumerate() {
            entry.order = (index + 1) as i64;
        }
    }
}

/// Move a profile one slot up (-1) or down (+1) and renumber the whole list, so
/// the order the user sees is the order that is stored. `false` means the move
/// would leave the list (already at that end, or the id is unknown) and nothing
/// changed. Mirrors `reorderProfileList`.
pub fn reorder(list: &mut ProfileList, id: &str, direction: i32) -> bool {
    sort_in_place(&mut list.profiles);
    let Some(from) = list.profiles.iter().position(|profile| profile.id == id) else {
        return false;
    };
    let to = from as i64 + i64::from(direction);
    if to < 0 || to >= list.profiles.len() as i64 {
        return false;
    }
    let entry = list.profiles.remove(from);
    list.profiles.insert(to as usize, entry);
    for (index, profile) in list.profiles.iter_mut().enumerate() {
        profile.order = (index + 1) as i64;
    }
    true
}

/// Drop junk, de-duplicate ids, cap the count and keep a stable order.
pub fn sanitise(list: &mut ProfileList) {
    let mut cleaned: Vec<Profile> = Vec::new();
    for mut profile in std::mem::take(&mut list.profiles) {
        normalise(&mut profile);
        if profile.id.trim().is_empty() {
            continue;
        }
        if cleaned.iter().any(|existing| existing.id == profile.id) {
            continue;
        }
        cleaned.push(profile);
        if cleaned.len() >= MAX_PROFILES {
            break;
        }
    }
    sort_in_place(&mut cleaned);
    list.profiles = cleaned;
    if let Some(active) = list.active_id.as_deref() {
        if !list.profiles.iter().any(|profile| profile.id == active) {
            list.active_id = None;
        }
    }
}

/* ----------------------------------------------------------- persistence */

fn file(dir: &Path) -> std::path::PathBuf {
    dir.join("profiles.json")
}

pub fn load(dir: &Path) -> ProfileList {
    let mut list = match fs::read_to_string(file(dir)) {
        Ok(raw) => serde_json::from_str::<ProfileList>(&raw).unwrap_or_default(),
        Err(_) => ProfileList::default(),
    };
    sanitise(&mut list);
    list
}

pub fn save(dir: &Path, list: &ProfileList) {
    let _ = fs::create_dir_all(dir);
    let target = file(dir);
    let tmp = target.with_extension("json.tmp");
    let Ok(json) = serde_json::to_string_pretty(list) else {
        return;
    };
    if fs::write(&tmp, json).is_err() {
        return;
    }
    crate::settings::set_owner_only(&tmp);
    let _ = fs::rename(&tmp, &target);
}

/* -------------------------------------------------------------- capturing */

fn settings_map(settings: &Settings) -> Map<String, Value> {
    match serde_json::to_value(settings) {
        Ok(Value::Object(map)) => map,
        _ => Map::new(),
    }
}

/// Snapshot the live settings into a new profile.
pub fn capture(
    settings: &Settings,
    input: &ProfileCapture,
    all_ids: &[String],
    pinned: &[String],
    selected: Option<&str>,
) -> Profile {
    let now = now_ms();
    let current = settings_map(settings);
    let mut captured: Map<String, Value> = Map::new();
    for key in SETTING_KEYS.iter() {
        if let Some(value) = current.get(*key) {
            captured.insert((*key).to_string(), value.clone());
        }
    }
    if input.appearance {
        for key in APPEARANCE_KEYS.iter() {
            if let Some(value) = current.get(*key) {
                captured.insert((*key).to_string(), value.clone());
            }
        }
    }

    let server_ids: Vec<String> = match input.server_scope.as_str() {
        "pinned" => all_ids.iter().filter(|id| pinned.contains(id)).cloned().collect(),
        "selected" => match selected {
            Some(id) if all_ids.iter().any(|entry| entry == id) => vec![id.to_string()],
            _ => Vec::new(),
        },
        _ => all_ids.to_vec(),
    };

    Profile {
        id: new_id(now),
        name: clamp_name(&input.name),
        settings: captured,
        server_ids,
        active_server_id: selected.map(str::to_string),
        appearance: input.appearance,
        order: 0,
        applied_at: None,
        created_at: now,
        updated_at: now,
    }
}

/* ---------------------------------------------------------------- applying */

/// The settings patch this profile writes, as a camelCase JSON object ready for
/// `settings::merge_patch`.
pub fn patch_of(profile: &Profile) -> Value {
    let mut patch = Map::new();
    for key in SETTING_KEYS.iter() {
        if let Some(value) = profile.settings.get(*key) {
            patch.insert((*key).to_string(), value.clone());
        }
    }
    if profile.appearance {
        for key in APPEARANCE_KEYS.iter() {
            if let Some(value) = profile.settings.get(*key) {
                patch.insert((*key).to_string(), value.clone());
            }
        }
    }
    Value::Object(patch)
}

/// Keys whose stored value differs from the live settings.
pub fn changes(current: &Settings, profile: &Profile) -> Vec<String> {
    let live = settings_map(current);
    let mut out = Vec::new();
    if let Value::Object(patch) = patch_of(profile) {
        for (key, value) in patch {
            if live.get(&key) != Some(&value) {
                out.push(key);
            }
        }
    }
    out
}

/// Does applying this profile mean tearing down a live tunnel?
pub fn needs_reconnect(current: &Settings, profile: &Profile) -> bool {
    changes(current, profile)
        .iter()
        .any(|key| RECONNECT_KEYS.contains(&key.as_str()))
}

/// Reconcile the captured servers with the vault: deleted ids drop out and the
/// remembered server falls back to the first surviving member, so applying a
/// profile never selects nothing. Mirrors `pruneServerIds`.
pub fn prune(profile: &Profile, available: &[String]) -> (Vec<String>, Option<String>) {
    let server_ids: Vec<String> = profile
        .server_ids
        .iter()
        .filter(|id| available.iter().any(|known| known == *id))
        .cloned()
        .collect();
    let active = match profile.active_server_id.as_deref() {
        Some(id) if available.iter().any(|known| known == id) => Some(id.to_string()),
        _ => server_ids.first().cloned(),
    };
    (server_ids, active)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn named(id: &str, created: i64) -> Profile {
        Profile {
            id: id.to_string(),
            name: l(id, id),
            settings: Map::new(),
            server_ids: Vec::new(),
            active_server_id: None,
            appearance: true,
            order: 0,
            applied_at: None,
            created_at: created,
            updated_at: created,
        }
    }

    #[test]
    fn capturing_keeps_only_the_profile_keys() {
        let mut settings = Settings::default();
        settings.socks_port = 20000;
        settings.theme = "frost".to_string();
        settings.language = "tr".to_string();
        let input = ProfileCapture {
            name: l("کار", "Work"),
            appearance: true,
            server_scope: "all".to_string(),
        };
        let ids = vec!["a".to_string(), "b".to_string()];
        let profile = capture(&settings, &input, &ids, &[], Some("b"));

        assert_eq!(profile.settings.get("socksPort"), Some(&Value::from(20000)));
        assert_eq!(profile.settings.get("theme"), Some(&Value::from("frost")));
        // Language is an app preference, never part of a profile.
        assert!(!profile.settings.contains_key("language"));
        assert_eq!(profile.server_ids, ids);
        assert_eq!(profile.active_server_id.as_deref(), Some("b"));
    }

    #[test]
    fn appearance_keys_only_travel_with_the_flag() {
        let settings = Settings::default();
        let input = ProfileCapture {
            name: l("ساده", "Plain"),
            appearance: false,
            server_scope: "pinned".to_string(),
        };
        let profile = capture(&settings, &input, &["a".to_string()], &[], None);
        assert!(!profile.settings.contains_key("theme"));
        assert!(changes(&settings, &profile).is_empty(), "an identical setup changes nothing");
    }

    #[test]
    fn unknown_keys_never_survive_normalising() {
        let mut profile = named("p1", 10);
        profile
            .settings
            .insert("language".to_string(), Value::from("tr"));
        profile.settings.insert("corePath".to_string(), Value::from("/tmp/x"));
        profile.settings.insert("routeMode".to_string(), Value::from("lan-direct"));
        profile.server_ids = vec!["a".into(), "a".into(), "  ".into(), "b".into()];
        profile.appearance = true;

        let mut list = ProfileList { profiles: vec![profile], active_id: Some("p1".into()) };
        sanitise(&mut list);

        let kept = &list.profiles[0].settings;
        assert!(kept.contains_key("routeMode"));
        assert!(!kept.contains_key("language"), "an app preference cannot ride along");
        assert!(!kept.contains_key("corePath"), "nor a path from a newer build");
        assert_eq!(list.profiles[0].server_ids, vec!["a".to_string(), "b".to_string()]);
        assert!(!list.profiles[0].appearance, "no appearance keys, no appearance switch");
        assert_eq!(list.active_id.as_deref(), Some("p1"));
    }

    #[test]
    fn the_list_is_capped_deduped_and_sorted() {
        let mut profiles = Vec::new();
        for index in 0..(MAX_PROFILES + 5) {
            profiles.push(named(&format!("p{}", index), (100 - index) as i64));
        }
        profiles.push(named("p0", 5)); // duplicate id
        let mut list = ProfileList { profiles, active_id: Some("gone".into()) };
        sanitise(&mut list);

        assert_eq!(list.profiles.len(), MAX_PROFILES);
        assert!(list.profiles.windows(2).all(|pair| pair[0].created_at <= pair[1].created_at));
        assert_eq!(list.active_id, None, "an active id that is not in the list is dropped");
    }

    #[test]
    fn a_manual_order_beats_capture_time() {
        let mut list = ProfileList {
            profiles: vec![named("newest", 300), named("oldest", 100), named("middle", 200)],
            active_id: None,
        };
        sanitise(&mut list);
        assert_eq!(
            list.profiles.iter().map(|p| p.id.clone()).collect::<Vec<_>>(),
            vec!["oldest", "middle", "newest"],
            "without a manual order, capture time decides"
        );

        // The user puts the newest first; numbering the whole list is what a
        // real move does, and it is what makes the order explicit.
        for (id, order) in [("newest", 1i64), ("oldest", 2i64), ("middle", 3i64)] {
            list.profiles
                .iter_mut()
                .find(|p| p.id == id)
                .expect("fixture")
                .order = order;
        }
        sanitise(&mut list);
        assert_eq!(
            list.profiles.iter().map(|p| p.id.clone()).collect::<Vec<_>>(),
            vec!["newest", "oldest", "middle"],
            "an explicit position wins over capture time"
        );

        // A negative position from a hand-edited file is clamped, not honoured.
        list.profiles
            .iter_mut()
            .find(|p| p.id == "middle")
            .expect("fixture")
            .order = -5;
        sanitise(&mut list);
        assert_eq!(list.profiles.iter().filter(|p| p.order < 0).count(), 0);
        assert_eq!(
            list.profiles[0].id, "middle",
            "clamped to zero, it sorts ahead of the numbered ones"
        );
    }

    #[test]
    fn a_capture_lands_at_the_end_of_an_ordered_list() {
        // Nothing numbered yet: capture order decides, so the newest is last.
        let mut list = ProfileList {
            profiles: vec![named("a", 1), named("b", 2)],
            active_id: None,
        };
        append(&mut list, named("c", 3));
        sanitise(&mut list);
        assert_eq!(
            list.profiles.iter().map(|p| p.id.clone()).collect::<Vec<_>>(),
            vec!["a", "b", "c"]
        );

        // The user moved "c" to the front — two moves, exactly what the UI does;
        // the next capture must not take its place.
        assert!(reorder(&mut list, "c", -1));
        assert!(reorder(&mut list, "c", -1));
        sanitise(&mut list);
        assert_eq!(list.profiles[0].id, "c");
        assert_eq!(
            list.profiles.iter().map(|p| p.order).collect::<Vec<_>>(),
            vec![1, 2, 3],
            "a move made the whole order explicit"
        );

        append(&mut list, named("d", 4));
        sanitise(&mut list);
        assert_eq!(
            list.profiles.iter().map(|p| p.id.clone()).collect::<Vec<_>>(),
            vec!["c", "a", "b", "d"],
            "the newcomer goes last and the hand-made order survives"
        );
        assert_eq!(
            list.profiles.iter().map(|p| p.order).collect::<Vec<_>>(),
            vec![1, 2, 3, 4]
        );
    }

    #[test]
    fn moving_renumbers_and_refuses_at_the_ends() {
        let mut list = ProfileList {
            profiles: vec![named("a", 1), named("b", 2), named("c", 3)],
            active_id: Some("b".into()),
        };
        sanitise(&mut list);

        assert!(reorder(&mut list, "c", -1));
        assert_eq!(
            list.profiles.iter().map(|p| p.id.clone()).collect::<Vec<_>>(),
            vec!["a", "c", "b"]
        );
        assert_eq!(
            list.profiles.iter().map(|p| p.order).collect::<Vec<_>>(),
            vec![1, 2, 3],
            "one move makes the whole order explicit"
        );
        assert_eq!(list.active_id.as_deref(), Some("b"), "moving never changes what is applied");

        // That move left "b" last and "a" first, so both ends refuse — and a
        // refused move leaves the list exactly as it was.
        assert!(!reorder(&mut list, "b", 1), "already last");
        assert!(!reorder(&mut list, "a", -1), "already first");
        assert!(!reorder(&mut list, "gone", -1), "unknown id");
        assert_eq!(list.profiles.len(), 3, "a refused move changes nothing");
        assert_eq!(
            list.profiles.iter().map(|p| p.id.clone()).collect::<Vec<_>>(),
            vec!["a", "c", "b"]
        );
        assert_eq!(list.profiles.iter().map(|p| p.order).collect::<Vec<_>>(), vec![1, 2, 3]);

        // A legal move in the other direction still works after the refusals.
        assert!(reorder(&mut list, "a", 1));
        assert_eq!(
            list.profiles.iter().map(|p| p.id.clone()).collect::<Vec<_>>(),
            vec!["c", "a", "b"]
        );
        assert_eq!(list.profiles.iter().map(|p| p.order).collect::<Vec<_>>(), vec![1, 2, 3]);
    }

    #[test]
    fn a_routing_change_asks_before_rebuilding() {
        let settings = Settings::default();
        let mut profile = named("p1", 1);
        profile.settings.insert("theme".to_string(), Value::from("paper"));
        assert!(!needs_reconnect(&settings, &profile), "appearance alone never rebuilds");

        profile.settings.insert("routeMode".to_string(), Value::from("iran-direct"));
        assert!(needs_reconnect(&settings, &profile));
        assert!(changes(&settings, &profile).contains(&"routeMode".to_string()));

        // The same value is not a change, so nothing has to be rebuilt.
        let mut identical = named("p2", 2);
        identical
            .settings
            .insert("routeMode".to_string(), Value::from(settings.route_mode.clone()));
        assert!(changes(&settings, &identical).is_empty());
    }

    #[test]
    fn pruning_drops_deleted_servers_and_picks_a_survivor() {
        let mut profile = named("p1", 1);
        profile.server_ids = vec!["gone".into(), "kept".into(), "also-kept".into()];
        profile.active_server_id = Some("gone".into());

        let available = vec!["kept".to_string(), "also-kept".to_string(), "new".to_string()];
        let (ids, active) = prune(&profile, &available);
        assert_eq!(ids, vec!["kept".to_string(), "also-kept".to_string()]);
        assert_eq!(active.as_deref(), Some("kept"), "the first surviving member takes over");

        // A remembered server that still exists wins.
        profile.active_server_id = Some("also-kept".into());
        assert_eq!(prune(&profile, &available).1.as_deref(), Some("also-kept"));

        // An empty vault leaves nothing selected rather than a dangling id.
        let (ids, active) = prune(&profile, &[]);
        assert!(ids.is_empty());
        assert_eq!(active, None);
    }

    #[test]
    fn names_are_clamped_and_never_empty() {
        let long = "ک".repeat(MAX_NAME_CHARS + 12);
        let clamped = clamp_name(&LString { fa: long.clone(), en: "  Work   setup ".into(), tr: None });
        assert_eq!(clamped.fa.chars().count(), MAX_NAME_CHARS);
        assert_eq!(clamped.en, "Work setup");

        let empty = clamp_name(&LString { fa: "   ".into(), en: "".into(), tr: None });
        assert!(!empty.fa.is_empty() && !empty.en.is_empty(), "a blank name still renders");
    }
}
