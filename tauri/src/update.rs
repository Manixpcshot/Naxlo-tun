//! Application update policy — the Rust mirror of `src/shared/update.ts`.
//!
//! Deciding *whether* an update should be offered is pure logic: which channel
//! the user follows, whether they skipped this exact version, whether it is
//! really newer than the running build, and which published asset belongs to
//! this operating system. Reading a release note is pure text: pick the section
//! written in the user's language and reduce the markdown to something a panel
//! can show.
//!
//! Both halves live here so the Rust edition and the Electron edition cannot
//! drift apart about what "newer" means — and so the rules can be unit-tested
//! without a network. What the Rust edition does *not* have is a self-installer
//! (packages come from GitHub Releases), so `commands::app_check_update`
//! reports and links, and `commands::app_download_update` answers honestly with
//! `false` instead of pretending to fetch anything.

use std::cmp::Ordering;
use std::time::Duration;

use serde_json::Value;

use crate::models::AppUpdateInfo;
use crate::util::now_ms;

/// Newest twenty releases: enough for a beta channel and a few skipped ones.
pub const FEED_URL: &str = "https://api.github.com/repos/Manixpcshot/Naxlo-tun/releases?per_page=20";
pub const REPO: &str = "Manixpcshot/Naxlo-tun";

/// One published asset, reduced to what the policy needs.
#[derive(Clone, Debug, PartialEq)]
pub struct ReleaseAsset {
    pub name: String,
    pub size: u64,
}

/// One release, reduced to what the policy needs.
#[derive(Clone, Debug, PartialEq)]
pub struct ReleaseSummary {
    /// Tag without the leading `v` («1.20.4»).
    pub version: String,
    pub tag: String,
    pub prerelease: bool,
    pub draft: bool,
    pub published_at: Option<i64>,
    pub url: Option<String>,
    /// The release body exactly as published (markdown, fa + en).
    pub body: String,
    pub assets: Vec<ReleaseAsset>,
}

/* ---------------------------------------------------------------- versions */

/// `v1.20.4` → `1.20.4`; a `-beta.1` suffix survives and sorts lower.
pub fn normalise_version(value: &str) -> String {
    let trimmed = value.trim();
    let without_v = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    without_v.to_string()
}

/// Numeric parts first, then the prerelease suffix. Missing parts count as
/// zero, so `1.21` and `1.21.0` are the same version.
fn split_version(value: &str) -> (Vec<u64>, String) {
    let normalised = normalise_version(value);
    let (core, pre) = match normalised.split_once('-') {
        Some((core, pre)) => (core, pre.to_string()),
        None => (normalised.as_str(), String::new()),
    };
    let numeric = core
        .split('.')
        .map(|part| part.trim().parse::<u64>().unwrap_or(0))
        .collect();
    (numeric, pre)
}

pub fn compare_versions(a: &str, b: &str) -> Ordering {
    let (left, left_pre) = split_version(a);
    let (right, right_pre) = split_version(b);
    let len = left.len().max(right.len());
    for index in 0..len {
        let l = *left.get(index).unwrap_or(&0);
        let r = *right.get(index).unwrap_or(&0);
        if l != r {
            return l.cmp(&r);
        }
    }
    // Same numbers: a release beats its own prerelease («1.21.0» > «1.21.0-beta.1»).
    match (left_pre.is_empty(), right_pre.is_empty()) {
        (true, true) => Ordering::Equal,
        (true, false) => Ordering::Greater,
        (false, true) => Ordering::Less,
        (false, false) => left_pre.cmp(&right_pre),
    }
}

/// True when `candidate` is strictly newer than what is running.
pub fn is_newer(candidate: &str, current: &str) -> bool {
    if candidate.trim().is_empty() || current.trim().is_empty() {
        return false;
    }
    compare_versions(candidate, current) == Ordering::Greater
}

/* ------------------------------------------------------------------ policy */

/// The release this app should offer, or `None` when there is nothing to offer.
///
/// Drafts never count. `stable` never sees a prerelease. A version the user
/// skipped is not offered again — but the moment something *newer* than the
/// skipped one appears, that one is, because skipping 1.21.0 is not a promise
/// to stay on 1.20.4 forever.
pub fn pick_release<'a>(
    releases: &'a [ReleaseSummary],
    channel: &str,
    current: &str,
    skipped: Option<&str>,
) -> Option<&'a ReleaseSummary> {
    let mut candidates: Vec<&ReleaseSummary> = releases
        .iter()
        .filter(|release| !release.draft)
        .filter(|release| channel == "beta" || !release.prerelease)
        .filter(|release| is_newer(&release.version, current))
        .filter(|release| skipped.map_or(true, |skipped| release.version != skipped))
        .collect();
    candidates.sort_by(|a, b| compare_versions(&b.version, &a.version));
    candidates.first().copied()
}

fn excluded_asset(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("portable") || lower.contains("rust-setup")
}

fn is_setup_exe(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.starts_with("naxlo-setup-") && lower.ends_with(".exe") && lower.len() > "naxlo-setup-.exe".len()
}

fn is_any_exe(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.starts_with("naxlo-") && lower.ends_with(".exe") && lower.len() > "naxlo-.exe".len()
}

fn is_appimage(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("linux-") && lower.ends_with(".appimage")
}

fn is_deb(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.starts_with("naxlo-") && lower.ends_with(".deb") && lower.len() > "naxlo-.deb".len()
}

fn is_macos_dmg(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("macos-") && lower.ends_with(".dmg")
}

fn is_naxlo_dmg(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.starts_with("naxlo-") && lower.ends_with(".dmg") && lower.len() > "naxlo-.dmg".len()
}

/// The asset worth naming and sizing for this OS, in preference order. The
/// Rust bundles are only the right answer for the Rust edition, so the Electron
/// patterns never match a checksum, a blockmap, a `latest.yml`, a portable
/// build or an APK.
pub fn asset_for_platform<'a>(release: &'a ReleaseSummary, os: &str) -> Option<&'a ReleaseAsset> {
    let patterns: &[fn(&str) -> bool] = match os {
        "windows" => &[is_setup_exe, is_any_exe],
        "macos" => &[is_macos_dmg, is_naxlo_dmg],
        _ => &[is_appimage, is_deb],
    };
    for pattern in patterns {
        if let Some(found) = release
            .assets
            .iter()
            .find(|asset| pattern(&asset.name) && !excluded_asset(&asset.name))
        {
            return Some(found);
        }
    }
    None
}

/* ------------------------------------------------------------ release notes */

/// The `## heading` lines of `text` as `(line start, line end, title)`.
/// Only level-two headings count, exactly like the TypeScript policy.
fn heading_offsets(text: &str) -> Vec<(usize, usize, String)> {
    let mut out = Vec::new();
    let mut offset = 0usize;
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim_end_matches(['\n', '\r']);
        if let Some(title) = level2_heading(trimmed) {
            out.push((offset, offset + trimmed.len(), title));
        }
        offset += line.len();
    }
    out
}

fn level2_heading(line: &str) -> Option<String> {
    let rest = line.strip_prefix("##")?;
    if !rest.starts_with(char::is_whitespace) {
        return None;
    }
    let title = rest.trim();
    if title.is_empty() || title.starts_with('#') {
        return None;
    }
    Some(title.to_string())
}

/// The section of a release body written in `lang`.
///
/// Naxlo publishes bilingual notes with `## English` and `## فارسی` headings; a
/// Turkish reader gets the English half rather than a wall of two languages.
/// Bodies without those headings are returned whole.
pub fn release_notes_section(body: &str, lang: &str) -> String {
    let text = body.trim();
    if text.is_empty() {
        return String::new();
    }
    let headings = heading_offsets(text);
    if headings.is_empty() {
        return text.to_string();
    }
    let needles: Vec<&str> = if lang == "fa" {
        vec!["فارسی", "persian", "farsi"]
    } else {
        vec!["english", "انگلیسی"]
    };
    let Some(index) = headings.iter().position(|(_, _, title)| {
        let lower = title.to_lowercase();
        needles.iter().any(|needle| lower.contains(&needle.to_lowercase()))
    }) else {
        return text.to_string();
    };
    let from = headings[index].1;
    let to = headings.get(index + 1).map(|heading| heading.0).unwrap_or(text.len());
    if from >= to {
        return String::new();
    }
    text[from..to].trim().to_string()
}

fn is_rule(line: &str) -> bool {
    let chars: Vec<char> = line.chars().collect();
    if chars.len() < 3 {
        return false;
    }
    let first = chars[0];
    (first == '-' || first == '*' || first == '_') && chars.iter().all(|c| *c == first)
}

fn is_table_separator(line: &str) -> bool {
    if !(line.starts_with('|') && line.ends_with('|') && line.len() > 1) {
        return false;
    }
    line.chars()
        .all(|c| c == '|' || c == '-' || c == ':' || c.is_whitespace())
}

fn table_row(line: &str) -> String {
    line.trim_matches('|')
        .split('|')
        .map(|cell| cell.trim())
        .filter(|cell| !cell.is_empty())
        .collect::<Vec<&str>>()
        .join(" — ")
}

fn heading_text(line: &str) -> Option<String> {
    let hashes = line.chars().take_while(|c| *c == '#').count();
    if !(1..=6).contains(&hashes) {
        return None;
    }
    let rest = &line[hashes..];
    if !rest.starts_with(char::is_whitespace) {
        return None;
    }
    let title = rest.trim();
    if title.is_empty() {
        return None;
    }
    Some(title.to_string())
}

fn list_or_quote(line: &str) -> String {
    let unquoted = line
        .strip_prefix("> ")
        .or_else(|| line.strip_prefix('>'))
        .unwrap_or(line);
    for marker in ["- ", "* ", "+ "] {
        if let Some(rest) = unquoted.strip_prefix(marker) {
            return format!("• {}", rest.trim());
        }
    }
    // «12. item» — an ordered list keeps its words and loses its number.
    let digits = unquoted.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits > 0 {
        let rest = &unquoted[digits..];
        if let Some(item) = rest.strip_prefix(". ") {
            return format!("• {}", item.trim());
        }
    }
    unquoted.to_string()
}

/// Replace `open … middle … close` spans with their first segment: images and
/// links keep their words and lose the URL.
fn unwrap_pairs(input: &str, open: &str, middle: &str, close: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find(open) {
        let after_open = &rest[start + open.len()..];
        let Some(mid) = after_open.find(middle) else {
            out.push_str(&rest[..start + open.len()]);
            rest = after_open;
            continue;
        };
        let label = &after_open[..mid];
        let tail = &after_open[mid + middle.len()..];
        let Some(end) = tail.find(close) else {
            out.push_str(&rest[..start + open.len()]);
            rest = after_open;
            continue;
        };
        out.push_str(&rest[..start]);
        out.push_str(label);
        rest = &tail[end + close.len()..];
    }
    out.push_str(rest);
    out
}

/// `**bold**`, `__bold__`, `*italic*`, `` `code` `` — down to their words.
fn unwrap_wrappers(input: &str, wrapper: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find(wrapper) {
        let after = &rest[start + wrapper.len()..];
        match after.find(wrapper) {
            Some(end) if !after[..end].trim().is_empty() => {
                out.push_str(&rest[..start]);
                out.push_str(&after[..end]);
                rest = &after[end + wrapper.len()..];
            }
            Some(_) => {
                out.push_str(&rest[..start + wrapper.len()]);
                rest = after;
            }
            None => {
                out.push_str(&rest[..start + wrapper.len()]);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find('<') {
        let after = &rest[start + 1..];
        let name = after.strip_prefix('/').unwrap_or(after);
        let opens_tag = name.chars().next().map_or(false, |c| c.is_ascii_alphabetic());
        match (opens_tag, after.find('>')) {
            (true, Some(end)) => {
                out.push_str(&rest[..start]);
                rest = &after[end + 1..];
            }
            _ => {
                out.push_str(&rest[..start + 1]);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

fn collapse_blank_lines(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut run = 0usize;
    for ch in input.chars() {
        if ch == '\n' {
            run += 1;
            if run <= 2 {
                out.push(ch);
            }
        } else {
            run = 0;
            out.push(ch);
        }
    }
    out
}

/// Bold, italics, code spans, images and links — down to their words.
fn inline_marks(text: &str) -> String {
    let without_images = unwrap_pairs(text, "![", "](", ")");
    let without_links = unwrap_pairs(&without_images, "[", "](", ")");
    let mut out = without_links;
    for wrapper in ["**", "__", "*", "_", "`"] {
        out = unwrap_wrappers(&out, wrapper);
    }
    strip_html_tags(&out)
}

/// Markdown → the plain text a panel can show.
///
/// Headings keep their words and lose their hashes, list items become bullets,
/// table rows become «cell — cell», emphasis and code marks disappear, links
/// keep their text, and fenced code blocks are dropped: a `git filter-repo`
/// incantation is not what somebody wants to read in an update panel.
pub fn markdown_to_text(markdown: &str) -> String {
    let mut lines: Vec<String> = Vec::new();
    let mut in_fence = false;
    for raw in markdown.split('\n') {
        let line = raw.trim_end_matches('\r').trim_end();
        let indented = line.trim_start();
        if indented.starts_with("```") || indented.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        if is_rule(indented) || is_table_separator(indented) {
            continue;
        }
        let text = line.trim();
        if text.is_empty() {
            lines.push(String::new());
            continue;
        }
        let converted = if text.starts_with('|') && text.ends_with('|') && text.len() > 1 {
            table_row(text)
        } else if let Some(title) = heading_text(text) {
            title
        } else {
            list_or_quote(text)
        };
        lines.push(inline_marks(&converted));
    }
    collapse_blank_lines(&lines.join("\n")).trim().to_string()
}

/// The notes for `lang`, as readable plain text (`None` when there are none).
pub fn notes_to_text(body: &str, lang: &str) -> Option<String> {
    let text = markdown_to_text(&release_notes_section(body, lang));
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

/* ------------------------------------------------------------ shape helpers */

/// GitHub's ISO-8601 `published_at` → epoch milliseconds.
///
/// No date crate is worth a dependency for one UTC timestamp, so the civil
/// calendar maths (Howard Hinnant's algorithm) is spelled out here.
fn epoch_ms(value: &str) -> Option<i64> {
    let (date, time) = value.split_once('T')?;
    let mut day_parts = date.split('-');
    let year: i64 = day_parts.next()?.trim().parse().ok()?;
    let month: i64 = day_parts.next()?.trim().parse().ok()?;
    let day: i64 = day_parts.next()?.trim().parse().ok()?;
    let mut time_parts = time.trim_end_matches('Z').split(':');
    let hour: i64 = time_parts.next()?.trim().parse().ok()?;
    let minute: i64 = time_parts.next().unwrap_or("0").trim().parse().ok()?;
    let second: i64 = time_parts
        .next()
        .unwrap_or("0")
        .split('.')
        .next()?
        .trim()
        .parse()
        .ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let y = if month <= 2 { year - 1 } else { year };
    let era = (if y >= 0 { y } else { y - 399 }) / 400;
    let year_of_era = y - era * 400;
    let shifted_month = if month > 2 { month - 3 } else { month + 9 };
    let day_of_year = (153 * shifted_month + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    let days = era * 146_097 + day_of_era - 719_468;
    Some(((days * 86_400) + hour * 3_600 + minute * 60 + second) * 1_000)
}

fn parse_release(value: &Value) -> Option<ReleaseSummary> {
    let tag = value.get("tag_name").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if tag.is_empty() {
        return None;
    }
    let assets = value
        .get("assets")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|asset| {
                    let name = asset.get("name").and_then(Value::as_str)?.to_string();
                    let size = asset.get("size").and_then(Value::as_u64).unwrap_or(0);
                    Some(ReleaseAsset { name, size })
                })
                .collect()
        })
        .unwrap_or_default();
    Some(ReleaseSummary {
        version: normalise_version(&tag),
        prerelease: value.get("prerelease").and_then(Value::as_bool).unwrap_or(false),
        draft: value.get("draft").and_then(Value::as_bool).unwrap_or(false),
        published_at: value
            .get("published_at")
            .and_then(Value::as_str)
            .and_then(epoch_ms),
        url: value.get("html_url").and_then(Value::as_str).map(String::from),
        body: value.get("body").and_then(Value::as_str).unwrap_or("").to_string(),
        tag,
        assets,
    })
}

/// A feed → summaries, newest first, junk dropped. A malformed entry must not
/// break the check; it simply is not chosen.
pub fn parse_feed(value: &Value) -> Vec<ReleaseSummary> {
    let Some(items) = value.as_array() else {
        return Vec::new();
    };
    let mut releases: Vec<ReleaseSummary> = items.iter().filter_map(parse_release).collect();
    releases.sort_by(|a, b| compare_versions(&b.version, &a.version));
    releases
}

/// Read the release feed. Never fails loudly: an unreachable or rate-limited
/// feed means "nothing offered", not an error in the user's face.
pub async fn fetch_releases() -> Vec<ReleaseSummary> {
    let client = match reqwest::Client::builder()
        .user_agent(concat!("naxlo/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(8))
        .build()
    {
        Ok(client) => client,
        Err(_) => return Vec::new(),
    };
    let response = client
        .get(FEED_URL)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .await;
    let Ok(response) = response else {
        return Vec::new();
    };
    if !response.status().is_success() {
        return Vec::new();
    }
    match response.json::<Value>().await {
        Ok(value) => parse_feed(&value),
        Err(_) => Vec::new(),
    }
}

fn release_page(tag: &str) -> String {
    format!("https://github.com/{}/releases/tag/{}", REPO, tag)
}

/// Turn a feed plus the user's policy into the answer the UI shows.
pub fn decide(
    releases: &[ReleaseSummary],
    current: &str,
    channel: &str,
    skipped: Option<&str>,
    lang: &str,
    os: &str,
) -> AppUpdateInfo {
    let checked_at = now_ms();
    let base = AppUpdateInfo {
        current: current.to_string(),
        latest: None,
        update_available: false,
        release_url: None,
        channel: channel.to_string(),
        prerelease: false,
        published_at: None,
        asset_name: None,
        size_bytes: None,
        notes: None,
        skipped: false,
        checked_at,
    };

    if let Some(wanted) = pick_release(releases, channel, current, skipped) {
        let asset = asset_for_platform(wanted, os);
        return AppUpdateInfo {
            latest: Some(wanted.version.clone()),
            update_available: true,
            release_url: Some(wanted.url.clone().unwrap_or_else(|| release_page(&wanted.tag))),
            prerelease: wanted.prerelease,
            published_at: wanted.published_at,
            asset_name: asset.map(|found| found.name.clone()),
            size_bytes: asset.map(|found| found.size),
            notes: notes_to_text(&wanted.body, lang),
            ..base
        };
    }

    // Nothing offered. When the only reason is a version the user dismissed,
    // say so — and keep its details, so the panel can show what was skipped and
    // undo it with one click instead of leaving a mystery.
    if skipped.is_some() {
        if let Some(ignored) = pick_release(releases, channel, current, None)
            .filter(|release| Some(release.version.as_str()) == skipped)
        {
            let asset = asset_for_platform(ignored, os);
            return AppUpdateInfo {
                latest: Some(ignored.version.clone()),
                skipped: true,
                release_url: Some(ignored.url.clone().unwrap_or_else(|| release_page(&ignored.tag))),
                prerelease: ignored.prerelease,
                published_at: ignored.published_at,
                asset_name: asset.map(|found| found.name.clone()),
                size_bytes: asset.map(|found| found.size),
                notes: notes_to_text(&ignored.body, lang),
                ..base
            };
        }
    }

    // Still report the newest release of the channel, so the panel can say «you
    // are on the newest version» with something to compare against.
    let newest = releases
        .iter()
        .find(|release| !release.draft && (channel == "beta" || !release.prerelease));
    AppUpdateInfo {
        latest: newest
            .map(|release| release.version.clone())
            .unwrap_or_else(|| current.to_string())
            .into(),
        ..base
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, prerelease: bool, assets: &[(&str, u64)]) -> ReleaseSummary {
        ReleaseSummary {
            version: normalise_version(tag),
            tag: tag.to_string(),
            prerelease,
            draft: false,
            published_at: Some(1_700_000_000_000),
            url: Some(release_page(tag)),
            body: String::new(),
            assets: assets
                .iter()
                .map(|(name, size)| ReleaseAsset { name: name.to_string(), size: *size })
                .collect(),
        }
    }

    #[test]
    fn versions_compare_by_numeric_parts() {
        assert_eq!(compare_versions("1.20.4", "1.20.3"), Ordering::Greater);
        assert_eq!(compare_versions("v1.20.4", "1.20.4"), Ordering::Equal);
        assert_eq!(compare_versions("1.21", "1.21.0"), Ordering::Equal);
        assert_eq!(compare_versions("1.20.10", "1.20.9"), Ordering::Greater, "not lexicographic");
        assert_eq!(compare_versions("1.21.0", "1.21.0-beta.1"), Ordering::Greater);
        assert_eq!(compare_versions("1.21.0-beta.2", "1.21.0-beta.1"), Ordering::Greater);
        assert!(!is_newer("1.20.4", "1.20.4"));
        assert!(!is_newer("", "1.20.4"));
    }

    #[test]
    fn the_channel_decides_what_is_offered() {
        let feed = vec![
            release("v1.21.0-beta.1", true, &[]),
            release("v1.20.5", false, &[]),
            release("v1.20.4", false, &[]),
        ];
        assert_eq!(
            pick_release(&feed, "stable", "1.20.4", None).map(|r| r.version.as_str()),
            Some("1.20.5"),
            "stable never sees a prerelease"
        );
        assert_eq!(
            pick_release(&feed, "beta", "1.20.5", None).map(|r| r.version.as_str()),
            Some("1.21.0-beta.1")
        );
        assert_eq!(pick_release(&feed, "stable", "1.20.5", None), None, "nothing newer");
    }

    #[test]
    fn a_skipped_version_is_not_offered_again_but_a_newer_one_is() {
        let feed = vec![release("v1.20.6", false, &[]), release("v1.20.5", false, &[])];
        assert_eq!(
            pick_release(&feed, "stable", "1.20.4", Some("1.20.5")).map(|r| r.version.as_str()),
            Some("1.20.6"),
            "skipping is not a promise to stay behind forever"
        );
        let only = vec![release("v1.20.5", false, &[])];
        assert_eq!(pick_release(&only, "stable", "1.20.4", Some("1.20.5")), None);
    }

    #[test]
    fn drafts_are_never_offered() {
        let mut drafted = release("v9.9.9", false, &[]);
        drafted.draft = true;
        let feed = vec![drafted, release("v1.20.5", false, &[])];
        assert_eq!(
            pick_release(&feed, "beta", "1.20.4", None).map(|r| r.version.as_str()),
            Some("1.20.5")
        );
    }

    #[test]
    fn each_platform_gets_its_own_installer() {
        let feed = release(
            "v1.20.5",
            false,
            &[
                ("Naxlo-Setup-1.20.5.exe", 126_000_000),
                ("Naxlo-Portable-1.20.5.exe", 125_000_000),
                ("Naxlo-Rust-Setup-1.20.5.exe", 9_000_000),
                ("Naxlo-Rust-v1.20.5-linux-amd64.AppImage", 12_000_000),
                ("Naxlo-Rust-v1.20.5-linux-amd64.deb", 11_000_000),
                ("Naxlo-Rust-v1.20.5-macos-arm64.dmg", 10_000_000),
                ("latest.yml", 400),
                ("SHA256SUMS.txt", 900),
                ("Naxlo-android-v1.20.5-debug.apk", 30_000_000),
            ],
        );
        assert_eq!(
            asset_for_platform(&feed, "windows").map(|a| a.name.as_str()),
            Some("Naxlo-Setup-1.20.5.exe")
        );
        assert_eq!(
            asset_for_platform(&feed, "linux").map(|a| a.name.as_str()),
            Some("Naxlo-Rust-v1.20.5-linux-amd64.AppImage")
        );
        assert_eq!(
            asset_for_platform(&feed, "macos").map(|a| a.name.as_str()),
            Some("Naxlo-Rust-v1.20.5-macos-arm64.dmg")
        );
        assert_eq!(asset_for_platform(&feed, "windows").map(|a| a.size), Some(126_000_000));
    }

    #[test]
    fn the_language_section_of_the_notes_is_the_one_shown() {
        let body = "## فارسی\n- اصلاح فلاش کنسول\n\n## English\n- Fixed the console flash\n";
        assert_eq!(release_notes_section(body, "fa"), "- اصلاح فلاش کنسول");
        assert_eq!(release_notes_section(body, "en"), "- Fixed the console flash");
        assert_eq!(release_notes_section(body, "tr"), "- Fixed the console flash", "Turkish reads English");
        assert_eq!(release_notes_section("just text", "fa"), "just text");
        assert_eq!(release_notes_section("   ", "fa"), "");
    }

    #[test]
    fn markdown_becomes_readable_text() {
        let body = "### Title\n\n- **bold** item\n- `code` and [a link](https://example.com)\n\n```\nrm -rf /\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n";
        let text = markdown_to_text(body);
        assert!(text.contains("Title"), "headings keep their words");
        assert!(text.contains("• bold item"), "list items become bullets");
        assert!(text.contains("• code and a link"), "links keep their label");
        assert!(!text.contains("rm -rf"), "fenced code is dropped");
        assert!(!text.contains("**") && !text.contains('`'), "marks disappear");
        assert!(text.contains("1 — 2"), "table rows become «cell — cell»");
        assert!(!text.contains("| - |"), "separator rows are dropped");
    }

    #[test]
    fn a_feed_is_parsed_newest_first_and_junk_is_dropped() {
        let feed = serde_json::json!([
            { "tag_name": "v1.20.4", "prerelease": false, "draft": false,
              "published_at": "2026-12-24T10:31:39Z",
              "html_url": "https://github.com/Manixpcshot/Naxlo-tun/releases/tag/v1.20.4",
              "body": "## English\n- notes\n",
              "assets": [{ "name": "Naxlo-Setup-1.20.4.exe", "size": 126164109 }] },
            { "tag_name": "v1.21.0-beta.1", "prerelease": true },
            { "prerelease": false },
            "nonsense"
        ]);
        let releases = parse_feed(&feed);
        assert_eq!(releases.len(), 2, "the entry without a tag is dropped");
        assert_eq!(releases[0].version, "1.21.0-beta.1", "newest first");
        assert_eq!(releases[1].assets[0].size, 126_164_109);
        assert_eq!(releases[1].published_at, Some(1_798_108_299_000));
    }

    #[test]
    fn an_iso_timestamp_becomes_epoch_milliseconds() {
        assert_eq!(epoch_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(epoch_ms("2026-12-24T10:31:39Z"), Some(1_798_108_299_000));
        assert_eq!(epoch_ms("2026-12-24T00:00:00Z"), Some(1_798_070_400_000));
        assert_eq!(epoch_ms("not a date"), None);
    }

    #[test]
    fn decide_reports_the_offer_the_channel_and_the_skip() {
        let feed = parse_feed(&serde_json::json!([
            { "tag_name": "v1.20.5", "body": "## فارسی\n- چیزی تازه\n\n## English\n- Something new\n",
              "assets": [{ "name": "Naxlo-Setup-1.20.5.exe", "size": 100 }] }
        ]));
        let offered = decide(&feed, "1.20.4", "stable", None, "fa", "windows");
        assert!(offered.update_available);
        assert_eq!(offered.latest.as_deref(), Some("1.20.5"));
        assert_eq!(offered.asset_name.as_deref(), Some("Naxlo-Setup-1.20.5.exe"));
        assert_eq!(offered.size_bytes, Some(100));
        assert_eq!(offered.notes.as_deref(), Some("• چیزی تازه"));
        assert!(!offered.skipped);

        let skipped = decide(&feed, "1.20.4", "stable", Some("1.20.5"), "en", "windows");
        assert!(!skipped.update_available);
        assert!(skipped.skipped);
        assert_eq!(skipped.notes.as_deref(), Some("• Something new"));

        let current = decide(&feed, "1.20.5", "stable", None, "en", "windows");
        assert!(!current.update_available && !current.skipped);
        assert_eq!(current.latest.as_deref(), Some("1.20.5"), "the newest release is still named");
    }
}
