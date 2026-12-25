/**
 * Settings normalisation — the one place that decides what a valid `Settings`
 * object looks like.
 *
 * `settings.json` is plain, user-editable JSON and it survives upgrades, so it
 * can hold anything: a port of `0`, `"socksPort": "10808"` as a string, a theme
 * id from a newer build, a language this build does not ship, a negative mux
 * concurrency. Every consumer used to trust those values, which meant a
 * hand-edited file could point Xray at an unusable port, leave `data-accent`
 * pointing at a block that does not exist, or hand `pickL()` a language it has
 * no column for. Both desktop editions now run whatever they read — and
 * whatever the UI patches — through `normaliseSettings()`, and the Rust edition
 * mirrors the same rules in `tauri/src/settings.rs`.
 */
import { ACCENT_IDS, DEFAULT_SETTINGS, type AccentId, type RouteMode, type Settings } from './types'
import type { Lang } from './i18n'
import { isThemeId, type ThemeId } from './themes'
import { UPDATE_CHANNELS, type UpdateChannel } from './update'

/** `v1.21.0-beta.1` → `1.21.0-beta.1`; anything else → null (nothing skipped). */
function versionText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim().replace(/^v/i, '')
  return /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(text) ? text : null
}

/** Privileged ports need root/admin, and 0 would pick a random ephemeral one. */
export const PORT_MIN = 1024
export const PORT_MAX = 65535
export const MUX_MIN = 1
export const MUX_MAX = 32
/** Beyond a day the "refresh subscriptions" timer is not a feature any more. */
export const REFRESH_MAX = 1440
/** A failover threshold below 50% would churn accounts; above 99% it never fires. */
export const FPN_THRESHOLD_MIN = 50
export const FPN_THRESHOLD_MAX = 99
/** Where the FPN bridge listens; below Naxlo's own SOCKS/HTTP ports on purpose. */
export const FPN_BRIDGE_PORT_DEFAULT = 10812
const FPN_TRANSPORTS = ['h1', 'h2'] as const

const LANGS: readonly Lang[] = ['fa', 'en', 'tr']
const CONNECTION_MODES = ['proxy', 'tun'] as const
const ROUTE_MODES: readonly RouteMode[] = ['all-proxy', 'iran-direct', 'lan-direct']
const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const
const XRAY_LOG_LEVELS = ['none', 'error', 'warning'] as const

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  if (typeof value !== 'string') return fallback
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

function whole(value: unknown, min: number, max: number, fallback: number): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN
  if (!Number.isFinite(numeric)) return fallback
  const rounded = Math.round(numeric)
  return rounded < min || rounded > max ? fallback : rounded
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function text(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  return trimmed === '' ? fallback : trimmed
}

/** A local inbound port: an integer in 1024…65535, or the default. */
export function clampPort(value: unknown, fallback: number): number {
  return whole(value, PORT_MIN, PORT_MAX, fallback)
}

/**
 * True when both local inbounds would bind the same port — Xray then fails to
 * start with an opaque "address already in use", so the UI refuses the value
 * and `connect()` reports it before spawning the core.
 */
export function portsCollide(settings: Pick<Settings, 'socksPort' | 'httpPort'>): boolean {
  return settings.socksPort === settings.httpPort
}

/**
 * Build a fully valid `Settings` from anything: a parsed file, a partial patch
 * merged over the current values, or `null`. Missing keys take the default,
 * out-of-range numbers and unknown enum values do too.
 */
export function normaliseSettings(input: unknown): Settings {
  const raw: Record<string, unknown> =
    typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
  const d = DEFAULT_SETTINGS

  let testUrl = d.testUrl
  if (typeof raw.testUrl === 'string' && raw.testUrl.trim() !== '') {
    try {
      const url = new URL(raw.testUrl.trim())
      // Anything else (file:, data:, socks:) cannot be probed over HTTP.
      if (url.protocol === 'http:' || url.protocol === 'https:') testUrl = url.toString()
    } catch {
      /* not a URL at all — keep the default probe target */
    }
  }

  return {
    socksPort: clampPort(raw.socksPort, d.socksPort),
    httpPort: clampPort(raw.httpPort, d.httpPort),
    listenAddress: text(raw.listenAddress, d.listenAddress),
    applySystemProxy: flag(raw.applySystemProxy, d.applySystemProxy),
    connectionMode: oneOf(raw.connectionMode, CONNECTION_MODES, d.connectionMode),
    routeMode: oneOf(raw.routeMode, ROUTE_MODES, d.routeMode),
    blockAds: flag(raw.blockAds, d.blockAds),
    muxEnabled: flag(raw.muxEnabled, d.muxEnabled),
    muxConcurrency: whole(raw.muxConcurrency, MUX_MIN, MUX_MAX, d.muxConcurrency),
    allowInsecure: flag(raw.allowInsecure, d.allowInsecure),
    testUrl,
    autoStart: flag(raw.autoStart, d.autoStart),
    autoUpdate: flag(raw.autoUpdate, d.autoUpdate),
    updateChannel: oneOf(raw.updateChannel, UPDATE_CHANNELS as readonly UpdateChannel[], d.updateChannel),
    updateAutoDownload: flag(raw.updateAutoDownload, d.updateAutoDownload),
    updateAutoInstall: flag(raw.updateAutoInstall, d.updateAutoInstall),
    // A skipped version is compared against feed tags, so keep it plain.
    updateSkippedVersion: versionText(raw.updateSkippedVersion),
    autoRefreshMinutes: whole(raw.autoRefreshMinutes, 0, REFRESH_MAX, d.autoRefreshMinutes),
    autoConnectLast: flag(raw.autoConnectLast, d.autoConnectLast),
    minimizeToTray: flag(raw.minimizeToTray, d.minimizeToTray),
    autoFailover: flag(raw.autoFailover, d.autoFailover),
    logLevel: oneOf(raw.logLevel, LOG_LEVELS, d.logLevel),
    accent: oneOf(raw.accent, ACCENT_IDS as readonly AccentId[], d.accent),
    theme: isThemeId(raw.theme) ? (raw.theme as ThemeId) : d.theme,
    reduceMotion: flag(raw.reduceMotion, d.reduceMotion),
    corePath: typeof raw.corePath === 'string' && raw.corePath.trim() !== '' ? raw.corePath.trim() : null,
    xrayLogLevel: oneOf(raw.xrayLogLevel, XRAY_LOG_LEVELS, d.xrayLogLevel),
    language: oneOf(raw.language, LANGS, d.language),
    // An exit location is a free-form code/name/'fastest'; '' means "recommended".
    fpnCountry: typeof raw.fpnCountry === 'string' ? raw.fpnCountry.trim().slice(0, 64) : d.fpnCountry,
    fpnTransport: oneOf(raw.fpnTransport, FPN_TRANSPORTS, d.fpnTransport),
    fpnSwitchThresholdPercent: whole(
      raw.fpnSwitchThresholdPercent,
      FPN_THRESHOLD_MIN,
      FPN_THRESHOLD_MAX,
      d.fpnSwitchThresholdPercent
    ),
    fpnAutoFailover: flag(raw.fpnAutoFailover, d.fpnAutoFailover),
    fpnBridgePort: clampPort(raw.fpnBridgePort, d.fpnBridgePort)
  }
}
