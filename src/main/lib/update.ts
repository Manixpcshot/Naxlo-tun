/**
 * Application update check — the decision half.
 *
 * Naxlo asks GitHub which releases exist and then applies its own policy: the
 * channel the user picked, the version they skipped, what is actually newer
 * than the running build, and which asset belongs to this operating system.
 * The chosen release's notes are reduced to readable plain text in the user's
 * language, so the update panel can say *what* changed and not just *that*
 * something did.
 *
 * Downloading, verifying and installing stay with electron-updater
 * (`src/main/lib/updater.ts`), which is driven by this decision rather than
 * doing its own: one policy, one place.
 *
 * The feed is read over the plain REST API with no token — a public repo needs
 * none, and a rate-limited or unreachable answer simply means "nothing
 * offered", never an error in the user's face.
 */
import { app } from 'electron'
import { log } from './logger'
import { getSettings } from './settings'
import type { AppUpdateInfo } from '../../shared/api'
import type { Lang } from '../../shared/i18n'
import {
  assetForPlatform,
  notesToText,
  pickRelease,
  toReleaseSummaries,
  type ReleaseSummary,
  type UpdateChannel
} from '../../shared/update'

const SCOPE = 'update'
const REPO = 'Manixpcshot/Naxlo-tun'
/** Newest twenty: enough for a beta channel and a few skipped versions. */
const FEED_URL = `https://api.github.com/repos/${REPO}/releases?per_page=20`
const FEED_TIMEOUT_MS = 8000

/** The release currently being offered, for the downloader to act on. */
let offered: ReleaseSummary | null = null

/** The release the last check offered (null when it offered nothing). */
export function offeredRelease(): ReleaseSummary | null {
  return offered
}

/** Read the release feed. Never throws; an unreadable feed is an empty list. */
export async function fetchReleases(): Promise<ReleaseSummary[]> {
  try {
    const response = await fetch(FEED_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `naxlo/${app.getVersion()}`,
        'X-GitHub-Api-Version': '2022-11-28'
      },
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS)
    })
    if (!response.ok) {
      log.warn(SCOPE, `release feed returned HTTP ${response.status}`)
      return []
    }
    return toReleaseSummaries(await response.json())
  } catch (err) {
    log.warn(SCOPE, 'release feed unreachable', err instanceof Error ? err.message : err)
    return []
  }
}

/** Turn a feed plus the user's policy into the answer the UI shows. */
export function decide(
  releases: ReleaseSummary[],
  options: { current: string; channel: UpdateChannel; skipped: string | null; lang: Lang; platform: string }
): AppUpdateInfo {
  const { current, channel, skipped, lang, platform } = options
  const base = {
    current,
    channel,
    checkedAt: Date.now(),
    latest: null,
    updateAvailable: false,
    releaseUrl: null,
    prerelease: false,
    publishedAt: null,
    assetName: null,
    sizeBytes: null,
    notes: null,
    skipped: false
  } satisfies AppUpdateInfo

  const wanted = pickRelease(releases, { channel, current, skipped })
  if (wanted) {
    offered = wanted
    const asset = assetForPlatform(wanted, platform)
    return {
      ...base,
      latest: wanted.version,
      updateAvailable: true,
      releaseUrl: wanted.url || `https://github.com/${REPO}/releases/tag/${wanted.tag}`,
      prerelease: wanted.prerelease,
      publishedAt: wanted.publishedAt,
      assetName: asset?.name ?? null,
      sizeBytes: asset?.size ?? null,
      notes: notesToText(wanted.body, lang) || null
    }
  }

  // Nothing offered. If the only reason is a version the user dismissed, say
  // so — and keep its details, so the panel can show what was skipped and undo
  // it with one click instead of leaving a mystery.
  const ignoring = skipped ? pickRelease(releases, { channel, current, skipped: null }) : null
  if (ignoring && ignoring.version === skipped) {
    offered = null
    const asset = assetForPlatform(ignoring, platform)
    return {
      ...base,
      latest: ignoring.version,
      skipped: true,
      releaseUrl: ignoring.url || `https://github.com/${REPO}/releases/tag/${ignoring.tag}`,
      prerelease: ignoring.prerelease,
      publishedAt: ignoring.publishedAt,
      assetName: asset?.name ?? null,
      sizeBytes: asset?.size ?? null,
      notes: notesToText(ignoring.body, lang) || null
    }
  }

  offered = null
  // Still report the newest release of the channel so the panel can say
  // «you are on the newest version» with something to compare against.
  const newest = releases.find((release) => !release.draft && (channel === 'beta' || !release.prerelease))
  return { ...base, latest: newest?.version ?? current }
}

/**
 * Ask GitHub and apply the user's policy. Safe to call as often as you like:
 * it never throws and never opens a browser.
 */
export async function checkAppUpdate(): Promise<AppUpdateInfo> {
  const settings = getSettings()
  const current = app.getVersion()
  const releases = await fetchReleases()
  const decision = decide(releases, {
    current,
    channel: settings.updateChannel,
    skipped: settings.updateSkippedVersion,
    lang: settings.language,
    platform: process.platform
  })
  log.info(
    SCOPE,
    `check: current=${current} channel=${decision.channel} offered=${decision.latest ?? 'none'}` +
      `${decision.updateAvailable ? ' (update)' : decision.skipped ? ' (skipped)' : ' (up to date)'}`
  )
  return decision
}
