/**
 * Application updates — the pure half.
 *
 * Deciding *whether* to update is a policy question (which channel, has the
 * user skipped this version, is it actually newer, which file belongs to this
 * operating system) and reading a release note is a text question. Both are
 * answerable without Electron, GitHub or a network, so both live here: main,
 * the Tauri shim and the smoke tests all use the same functions, which is why
 * the desktop app and the Rust edition cannot drift apart on what "newer"
 * means.
 *
 * The mechanics — downloading, verifying the sha512 from `latest.yml`,
 * differential blockmap downloads and the single restart — stay with
 * electron-updater in `src/main/lib/updater.ts`.
 */
import type { Lang } from './i18n'

/** Which releases the app is allowed to move to. */
export type UpdateChannel = 'stable' | 'beta'

export const UPDATE_CHANNELS: UpdateChannel[] = ['stable', 'beta']

/** How often a running app re-asks GitHub (launch is checked separately). */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

/** One release, reduced to the fields the update policy needs. */
export interface ReleaseSummary {
  /** Tag without the leading `v` («1.20.4»). */
  version: string
  tag: string
  prerelease: boolean
  draft: boolean
  publishedAt: number | null
  url: string
  /** The release body, exactly as published (markdown, fa + en). */
  body: string
  assets: ReleaseAsset[]
}

export interface ReleaseAsset {
  name: string
  size: number
}

/* ---------------------------------------------------------------- versions */

/** `v1.20.4` → `1.20.4`, and a `-beta.1` suffix survives (it sorts lower). */
export function normaliseVersion(value: string): string {
  return String(value ?? '')
    .trim()
    .replace(/^v/i, '')
}

/** Numeric-part comparison; a prerelease of a version sorts before it. */
export function compareVersions(a: string, b: string): number {
  const left = splitVersion(a)
  const right = splitVersion(b)
  for (let i = 0; i < Math.max(left.numeric.length, right.numeric.length); i++) {
    const diff = (left.numeric[i] ?? 0) - (right.numeric[i] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  // Same numbers: a release beats its own prerelease («1.21.0» > «1.21.0-beta.1»).
  if (left.pre && !right.pre) return -1
  if (!left.pre && right.pre) return 1
  if (left.pre && right.pre) return left.pre < right.pre ? -1 : left.pre > right.pre ? 1 : 0
  return 0
}

function splitVersion(value: string): { numeric: number[]; pre: string } {
  const [core, ...rest] = normaliseVersion(value).split('-')
  const numeric = (core ?? '').split('.').map((part) => Number.parseInt(part, 10))
  return { numeric: numeric.map((n) => (Number.isFinite(n) ? n : 0)), pre: rest.join('-') }
}

/** True when `candidate` is strictly newer than what is running. */
export function isNewer(candidate: string, current: string): boolean {
  if (!candidate || !current) return false
  return compareVersions(candidate, current) > 0
}

/** A prerelease belongs to the beta channel; everything else is stable. */
export function channelOf(release: Pick<ReleaseSummary, 'prerelease'>): UpdateChannel {
  return release.prerelease ? 'beta' : 'stable'
}

/* ------------------------------------------------------------------ policy */

export interface PickReleaseOptions {
  channel: UpdateChannel
  /** Version currently running. */
  current: string
  /** A version the user dismissed; it is not offered again. */
  skipped?: string | null
}

/**
 * The release this app should offer, or null when there is nothing to offer.
 *
 * Drafts never count. `stable` never sees a prerelease. A version the user
 * skipped is not offered again — but the moment something *newer* than the
 * skipped one appears, that one is, because skipping 1.21.0 is not a promise
 * to stay on 1.20.4 forever.
 */
export function pickRelease(releases: ReleaseSummary[], options: PickReleaseOptions): ReleaseSummary | null {
  const { channel, current, skipped } = options
  const wanted = releases
    .filter((release) => !release.draft)
    .filter((release) => channel === 'beta' || !release.prerelease)
    .filter((release) => isNewer(release.version, current))
    .filter((release) => !skipped || release.version !== skipped)
    .sort((a, b) => compareVersions(b.version, a.version))
  return wanted[0] ?? null
}

/**
 * Platforms' own installers, in preference order. The Rust bundles
 * (`Naxlo-Rust-*`) are only the right answer for the Rust edition, so the
 * Electron patterns list the NSIS installer first and never match a checksum,
 * a blockmap, a `latest.yml`, a portable build or an APK.
 */
const ASSET_PATTERNS: Record<string, RegExp[]> = {
  win32: [/^Naxlo-Setup-.+\.exe$/i, /^Naxlo-.+\.exe$/i],
  linux: [/linux-.+\.AppImage$/i, /^Naxlo-.+\.deb$/i],
  darwin: [/macos-.+\.dmg$/i, /^Naxlo-.+\.dmg$/i]
}

/** The asset worth naming and sizing for this OS, or null when absent. */
export function assetForPlatform(release: ReleaseSummary, platform: string): ReleaseAsset | null {
  const patterns = ASSET_PATTERNS[platform] ?? ASSET_PATTERNS.win32
  for (const pattern of patterns) {
    const match = release.assets.find((asset) => pattern.test(asset.name) && !/Portable|Rust-Setup/i.test(asset.name))
    if (match) return match
  }
  return null
}

/* ------------------------------------------------------------ release notes */

/**
 * The section of a release body written in `lang`.
 *
 * Naxlo publishes bilingual notes with `## English` and `## فارسی` headings;
 * a Turkish reader gets the English half rather than a wall of two languages.
 * Bodies without those headings are returned whole.
 */
export function releaseNotesSection(body: string, lang: Lang): string {
  const text = String(body ?? '')
  if (!text.trim()) return ''
  const headings = [...text.matchAll(/^##\s+(.+?)\s*$/gm)]
  if (headings.length === 0) return text.trim()
  const wanted = lang === 'fa' ? /فارسی|persian|farsi/i : /english|انگلیسی/i
  const start = headings.findIndex((match) => wanted.test(match[1]))
  if (start < 0) return text.trim()
  const from = (headings[start].index ?? 0) + headings[start][0].length
  // The next heading of the same level (or higher) ends the section — but the
  // `###` subsections inside it belong to it.
  const nextTop = headings.slice(start + 1).find((match) => /^##\s/.test(match[0]) && !/^###/.test(match[0]))
  const to = nextTop ? (nextTop.index ?? text.length) : text.length
  return text.slice(from, to).trim()
}

/**
 * Markdown → the plain text a dialog can show.
 *
 * Headings keep their words and lose their hashes, list items become bullets,
 * table rows become «cell — cell», emphasis and code marks disappear, links
 * keep their text, and fenced code blocks are dropped: a `git filter-repo`
 * incantation is not what somebody wants to read in an update panel.
 */
export function markdownToText(markdown: string): string {
  const lines: string[] = []
  let inFence = false
  for (const raw of String(markdown ?? '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '')
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue
    if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue // a table's separator row
    let text = line.trim()
    if (!text) {
      lines.push('')
      continue
    }
    if (text.startsWith('|') && text.endsWith('|')) {
      const cells = text
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim())
        .filter((cell) => cell !== '')
      text = cells.join(' — ')
    } else {
      const heading = /^(#{1,6})\s+(.*)$/.exec(text)
      if (heading) text = heading[2]
      else text = text.replace(/^>\s?/, '').replace(/^([-*+]|\d+\.)\s+/, '• ')
    }
    lines.push(inlineMarks(text))
  }
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Bold, italics, code spans, images and links — down to their words. */
function inlineMarks(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_all, label: string, url: string) => (label ? label : url))
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)([^\s*_][^*_]*)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, '')
}

/** The notes for `lang`, as readable plain text ('' when there are none). */
export function notesToText(body: string, lang: Lang): string {
  return markdownToText(releaseNotesSection(body, lang))
}

/* ------------------------------------------------------------ shape helpers */

/**
 * A GitHub API release → the summary the policy works with. Anything missing
 * degrades to an empty/neutral value rather than throwing: a malformed entry
 * in the feed must not break the update check, it should just not be chosen.
 */
export function toReleaseSummary(raw: unknown): ReleaseSummary | null {
  const data = (raw ?? {}) as Record<string, unknown>
  const tag = typeof data.tag_name === 'string' ? data.tag_name : ''
  if (!tag) return null
  const assets = Array.isArray(data.assets)
    ? (data.assets as Record<string, unknown>[])
        .filter((asset) => typeof asset?.name === 'string')
        .map((asset) => ({
          name: String(asset.name),
          size: Number.isFinite(Number(asset.size)) ? Math.max(0, Number(asset.size)) : 0
        }))
    : []
  const published = typeof data.published_at === 'string' ? Date.parse(data.published_at) : Number.NaN
  return {
    version: normaliseVersion(tag),
    tag,
    prerelease: data.prerelease === true,
    draft: data.draft === true,
    publishedAt: Number.isFinite(published) ? published : null,
    url: typeof data.html_url === 'string' ? data.html_url : '',
    body: typeof data.body === 'string' ? data.body : '',
    assets
  }
}

/** A feed → summaries, newest first, junk dropped. */
export function toReleaseSummaries(raw: unknown): ReleaseSummary[] {
  if (!Array.isArray(raw)) return []
  const out: ReleaseSummary[] = []
  for (const entry of raw) {
    const summary = toReleaseSummary(entry)
    if (summary) out.push(summary)
  }
  return out.sort((a, b) => compareVersions(b.version, a.version))
}
