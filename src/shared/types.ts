/**
 * Naxlo — shared contracts between main, preload and renderer.
 *
 * SECURITY NOTE
 * -------------
 * Nothing in this file may ever carry a raw secret into a log line. The types
 * below intentionally describe *masked* views of sensitive values; the raw
 * subscription URL, UUIDs, private keys and short IDs live only inside the
 * encrypted store in the main process (see `src/main/lib/secretStore.ts`).
 */

import type { LString, Lang } from './i18n'
import type { ThemeId } from './themes'
import type { TrafficSample } from './traffic'
import type { UpdateChannel } from './update'
import type { PortIssue } from './ports'
import { FPN_SERVER_ID, type FpnState } from './fpn'

export const APP_NAME = 'naxlo'

export type Protocol = 'vless' | 'vmess' | 'trojan' | 'shadowsocks' | 'fpn' | 'unknown'
export type SecurityType = 'none' | 'tls' | 'reality' | 'xtls'
export type NetworkType =
  | 'tcp'
  | 'ws'
  | 'grpc'
  | 'h2'
  | 'quic'
  | 'kcp'
  | 'splithttp'
  | 'xhttp'
  | 'unknown'

/** A parsed proxy configuration. Secrets are stored but never logged. */
export interface ServerConfig {
  /** Stable identifier: sha256(protocol|address|port|credential) truncated. */
  id: string
  name: string
  protocol: Protocol
  /** Whether Naxlo knows how to build an Xray outbound for it. */
  supported: boolean
  /**
   * Human readable reason when `supported` is false. Localized; entries saved
   * by an older release are plain Persian text, so readers must accept both.
   */
  unsupportedReason?: string | LString
  address: string
  port: number
  /** UUID (vless/vmess) or password (trojan/ss). Sensitive. */
  credential: string
  flow?: string
  encryption?: string
  security: SecurityType
  network: NetworkType
  sni?: string
  alpn?: string[]
  fingerprint?: string
  allowInsecure?: boolean
  /** REALITY public key. Sensitive. */
  pbk?: string
  /** REALITY short id. Sensitive. */
  sid?: string
  spiderX?: string
  /** Transport options */
  host?: string
  path?: string
  serviceName?: string
  grpcMultiMode?: boolean
  headerType?: string
  quicSecurity?: string
  quicKey?: string
  xhttpMode?: string
  /** Multiplexing */
  mux?: boolean
  muxConcurrency?: number
  /** Metadata */
  addedAt: number
  source: 'subscription' | 'manual' | 'import'
  /** Which subscription produced this server (null = manual/import). */
  subscriptionId: string | null
  latencyMs: number | null
  latencyAt: number | null
  /** Original link, kept only inside the encrypted store. Never sent to logs. */
  raw?: string
}

/** Traffic quota reported by the subscription panel (`subscription-userinfo`). */
export interface SubUserinfo {
  upload: number
  download: number
  /** 0 means unlimited. */
  total: number
  /** Unix seconds; null when the panel reports no expiry. */
  expire: number | null
}

/**
 * A stored subscription (vault side — the raw URL lives only in the
 * encrypted store and is never logged).
 */
export interface StoredSubscription {
  id: string
  url: string
  /** Taken from the `profile-title` response header when the panel sends one. */
  name: string | null
  userinfo: SubUserinfo | null
  updatedAt: number | null
  lastError: string | LString | null
  /** Set for file-based subscriptions (imported from disk instead of a URL). */
  filePath?: string | null
  /** Password of an encrypted ZIP import — stored encrypted, never logged. */
  password?: string | null
}

/** The shape handed to the renderer: secrets are masked unless revealed. */
export interface ServerView extends Omit<ServerConfig, 'credential' | 'pbk' | 'sid' | 'raw' | 'address'> {
  /** Whether the user pinned this server to the top of its group. */
  pinned: boolean
  credentialMasked: string
  pbkMasked?: string
  sidMasked?: string
  addressMasked: string
  /** Full address, only present when the user explicitly revealed secrets. */
  address?: string
  /** Revealed secrets, only present when the user explicitly asked for them. */
  credential?: string
  pbk?: string
  sid?: string
  raw?: string
}

export type ConnectionState =
  | 'idle'
  | 'preparing'
  | 'starting'
  | 'connected'
  | 'stopping'
  | 'error'
  | 'core-missing'

export type RouteMode = 'all-proxy' | 'iran-direct' | 'lan-direct'

export interface CoreStatus {
  ready: boolean
  /** Resolved absolute path of the executable (never contains secrets). */
  path: string | null
  version: string | null
  source: 'bundled' | 'downloaded' | 'custom' | 'dev' | null
  downloading: boolean
  progress: number | null
  error: string | LString | null
}

export interface SubscriptionView {
  id: string
  /** Panel-provided title, falling back to the URL host in the UI. */
  name: string | null
  /** e.g. `https://exa••••••••••.com/sub/ab••••••` */
  maskedUrl: string
  updatedAt: number | null
  userinfo: SubUserinfo | null
  lastError: string | LString | null
  fetching: boolean
  totalConfigs: number
  supportedConfigs: number
  /** True for subscriptions imported from a local file. */
  isFile?: boolean
}

export interface PublicIdentity {
  ip: string
  country?: string
  countryCode?: string
  city?: string
  asn?: string
  checkedAt: number
}

export interface AppState {
  connection: ConnectionState
  /** Bumped whenever the server list changes, so the renderer can refetch. */
  serversRevision: number
  /** The server chosen in the list (vault selection). */
  selectedServerId: string | null
  activeServerId: string | null
  activeSubscriptionId: string | null
  activeServerName: string | null
  activeServerAddressMasked: string | null
  socksPort: number
  httpPort: number
  systemProxyEnabled: boolean
  systemProxyApplied: boolean
  startedAt: number | null
  lastError: string | LString | null
  latencyMs: number | null
  /** Live volume of the open session — null while disconnected. */
  sessionTraffic: TrafficSample | null
  /** A local-port conflict the user can act on; null when nothing blocks. */
  portIssue: PortIssue | null
  identity: PublicIdentity | null
  update: UpdateState
  core: CoreStatus
  subscriptions: SubscriptionView[]
  /** Mozilla VPN (Firefox Account) engine snapshot. */
  fpn: FpnState
}

export interface UpdateState {
  checking: boolean
  downloading: boolean
  /** 0…1 while downloading; null means "indeterminate". */
  progress: number | null
  availableVersion: string | null
  downloadedVersion: string | null
  error: string | LString | null
  /** True once an update is staged and will install on next launch. */
  ready: boolean
  /** When GitHub was last asked, so the UI can say «5 minutes ago». */
  lastCheckedAt: number | null
  /** The offered release's page. */
  releaseUrl: string | null
  /** Its notes for the current language, already plain text. */
  notes: string | null
  /** Size of this platform's installer, when the feed reported one. */
  sizeBytes: number | null
  publishedAt: number | null
  /** True when the offered release is a prerelease (beta channel). */
  prerelease: boolean
  /** Bytes the downloader expects to fetch, once it knows. */
  totalBytes: number | null
  /** Bytes already on disk for the in-flight download. */
  transferredBytes: number | null
  /** Current download speed, for the «12 MB/s» read-out. */
  bytesPerSecond: number | null
}

export interface Settings {
  socksPort: number
  httpPort: number
  listenAddress: string
  applySystemProxy: boolean
  /** 'proxy' = local SOCKS/HTTP + system proxy; 'tun' = system-wide Wintun tunnel. */
  connectionMode: 'proxy' | 'tun'
  routeMode: RouteMode
  blockAds: boolean
  muxEnabled: boolean
  muxConcurrency: number
  allowInsecure: boolean
  testUrl: string
  autoStart: boolean
  /** Master switch: ask GitHub on launch and every few hours while running. */
  autoUpdate: boolean
  /** 'stable' ignores prereleases; 'beta' takes the newest of either. */
  updateChannel: UpdateChannel
  /** Fetch a wanted update in the background without asking first. */
  updateAutoDownload: boolean
  /** Restart once, by itself, when a download has been verified. */
  updateAutoInstall: boolean
  /** A version the user dismissed — not offered again until something newer. */
  updateSkippedVersion: string | null
  autoRefreshMinutes: number
  autoConnectLast: boolean
  minimizeToTray: boolean
  /** Switch to the next best server after repeated probe failures. */
  autoFailover: boolean
  logLevel: 'error' | 'warn' | 'info' | 'debug'
  accent: AccentId
  /**
   * Appearance theme. `dark` is the signature near-black look and the default;
   * nine more ship in `src/shared/themes.ts` (seven dark, three light). Unknown
   * values from an older or newer vault fall back to `dark`.
   */
  theme: ThemeId
  reduceMotion: boolean
  corePath: string | null
  xrayLogLevel: 'none' | 'error' | 'warning'
  language: Lang
  /**
   * Mozilla VPN (Firefox Private Network) exit location: '' = the anycast
   * recommendation, a country code or name, or 'fastest' to measure them.
   */
  fpnCountry: string
  /** 'h2' multiplexes over one connection; 'h1' survives networks that kill those. */
  fpnTransport: 'h1' | 'h2'
  /** Share of an account's monthly allowance that hands over to the next account. */
  fpnSwitchThresholdPercent: number
  /** Move to the next stored Firefox Account when one runs out or fails. */
  fpnAutoFailover: boolean
  /** Loopback port of the FPN bridge Xray connects through. */
  fpnBridgePort: number
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'core'

export interface LogEntry {
  id: number
  at: number
  level: LogLevel
  scope: string
  message: string
}

export interface Toast {
  id: string
  kind: 'success' | 'error' | 'info' | 'warning'
  title: string | LString
  message?: string | LString
}

/** IPC channel names — kept in one place so main/preload/renderer stay in sync. */
/** One recorded proxy session (desktop stats page). */
export interface SessionStat {
  serverId: string
  serverName: string
  country: string | null
  mode: 'proxy' | 'tun'
  startedAt: number
  /** 0 while the session is still open (app running / crashed). */
  endedAt: number
  /** 'user' | 'failover' | 'failure' | 'app-exit' | … */
  reason: string
  /** Bytes local apps handed to the core during this session. */
  upBytes: number
  /** Bytes the core handed back to them. */
  downBytes: number
  /** 'core' = Xray's own counters, 'iface' = OS interface estimate. */
  trafficSource?: 'core' | 'iface' | null
}

/** One download-throughput measurement taken through the local proxy. */
export interface SpeedSample {
  at: number
  mbps: number
  ms: number
}

/** Usage statistics kept inside the encrypted vault. */
export interface StatsPayload {
  sessions: SessionStat[]
  speed: SpeedSample[]
}

export const IPC = {
  stateGet: 'naxlo:state:get',
  stateChanged: 'naxlo:state:changed',
  serversList: 'naxlo:servers:list',
  serversSelect: 'naxlo:servers:select',
  serversReveal: 'naxlo:servers:reveal',
  serversRemove: 'naxlo:servers:remove',
  serversClear: 'naxlo:servers:clear',
  serversTest: 'naxlo:servers:test',
  serversPin: 'naxlo:servers:pin',
  panic: 'naxlo:panic',
  serversTestAll: 'naxlo:servers:test-all',
  serversLatency: 'naxlo:servers:latency',
  subscriptionSave: 'naxlo:subscription:save',
  subscriptionReveal: 'naxlo:subscription:reveal',
  subscriptionRefresh: 'naxlo:subscription:refresh',
  subscriptionClear: 'naxlo:subscription:clear',
  subscriptionImportFile: 'naxlo:subscription:import-file',
  subscriptionRemove: 'naxlo:subscription:remove',
  speedTest: 'naxlo:speed:test',
  statsGet: 'naxlo:stats:get',
  statsClear: 'naxlo:stats:clear',
  trafficGet: 'naxlo:traffic:get',
  portsProbe: 'naxlo:ports:probe',
  portsFree: 'naxlo:ports:free',
  portsAutoPick: 'naxlo:ports:auto-pick',
  portIssueDismiss: 'naxlo:ports:dismiss',
  connect: 'naxlo:connect',
  disconnect: 'naxlo:disconnect',
  fpnSignIn: 'naxlo:fpn:sign-in',
  fpnCode: 'naxlo:fpn:code',
  fpnUnblock: 'naxlo:fpn:unblock',
  fpnBrowserSignIn: 'naxlo:fpn:browser-sign-in',
  fpnCancelSignIn: 'naxlo:fpn:cancel-sign-in',
  fpnRemove: 'naxlo:fpn:remove',
  fpnSetActive: 'naxlo:fpn:set-active',
  fpnReorder: 'naxlo:fpn:reorder',
  fpnRefreshServers: 'naxlo:fpn:refresh-servers',
  fpnLocations: 'naxlo:fpn:locations',
  fpnPing: 'naxlo:fpn:ping',
  fpnExportBackup: 'naxlo:fpn:export-backup',
  fpnImportBackup: 'naxlo:fpn:import-backup',
  settingsGet: 'naxlo:settings:get',
  settingsSet: 'naxlo:settings:set',
  profilesList: 'naxlo:profiles:list',
  profilesCapture: 'naxlo:profiles:capture',
  profilesRename: 'naxlo:profiles:rename',
  profilesRemove: 'naxlo:profiles:remove',
  profilesApply: 'naxlo:profiles:apply',
  profilesMove: 'naxlo:profiles:move',
  /** main → renderer: the tray asked to apply a profile that needs a confirm. */
  profilesConfirm: 'naxlo:profiles:confirm',
  coreEnsure: 'naxlo:core:ensure',
  corePick: 'naxlo:core:pick',
  coreCheckUpdate: 'naxlo:core:check-update',
  logsGet: 'naxlo:logs:get',
  logsClear: 'naxlo:logs:clear',
  logsChanged: 'naxlo:logs:changed',
  toast: 'naxlo:toast',
  windowMinimize: 'naxlo:window:minimize',
  windowMaximize: 'naxlo:window:maximize',
  windowClose: 'naxlo:window:close',
  shellOpen: 'naxlo:shell:open',
  clipboardWrite: 'naxlo:clipboard:write',
  appInfo: 'naxlo:app:info',
  appUpdate: 'naxlo:app:update',
  appDownloadUpdate: 'naxlo:app:download-update',
  appInstallUpdate: 'naxlo:app:install-update',
  appIsAdmin: 'naxlo:app:is-admin',
  appRelaunchElevated: 'naxlo:app:relaunch-elevated'
} as const

/**
 * Accent tints. Orthogonal to the palette: every accent ships against every
 * theme in `src/shared/themes.ts`. `tauri/src/settings.rs` clamps to the same
 * list (`ACCENT_IDS`).
 */
export type AccentId = 'cyan' | 'violet' | 'emerald' | 'amber' | 'rose'

export const ACCENT_IDS: AccentId[] = ['cyan', 'violet', 'emerald', 'amber', 'rose']

export const DEFAULT_SETTINGS: Settings = {
  socksPort: 10808,
  httpPort: 10809,
  listenAddress: '127.0.0.1',
  applySystemProxy: true,
  connectionMode: 'proxy',
  routeMode: 'all-proxy',
  blockAds: false,
  muxEnabled: false,
  muxConcurrency: 8,
  allowInsecure: false,
  testUrl: 'https://www.gstatic.com/generate_204',
  autoStart: false,
  autoUpdate: true,
  updateChannel: 'stable',
  updateAutoDownload: true,
  updateAutoInstall: true,
  updateSkippedVersion: null,
  autoRefreshMinutes: 0,
  autoConnectLast: false,
  minimizeToTray: true,
  autoFailover: true,
  logLevel: 'info',
  accent: 'cyan',
  theme: 'dark',
  reduceMotion: false,
  corePath: null,
  xrayLogLevel: 'warning',
  language: 'fa',
  fpnCountry: '',
  fpnTransport: 'h2',
  fpnSwitchThresholdPercent: 90,
  fpnAutoFailover: true,
  fpnBridgePort: 10812
}

/** Pseudo server id: let Naxlo pick the best healthy server. */
export const AUTO_SERVER_ID = 'auto'

/**
 * The synthetic server entry for the Mozilla VPN (FPN) exit.
 *
 * It carries no address or credential of its own — the bridge decides both at connect
 * time — but it must be a complete `ServerConfig` so the list, the tray, the connection
 * state and the statistics all work without a second code path.
 */
export function fpnServerConfig(name: string): ServerConfig {
  return {
    id: FPN_SERVER_ID,
    name,
    protocol: 'fpn',
    supported: true,
    address: 'vpn.mozilla.org',
    port: 443,
    credential: '',
    security: 'none',
    network: 'tcp',
    addedAt: 0,
    source: 'manual',
    subscriptionId: null,
    latencyMs: null,
    latencyAt: null
  }
}

export const PINNED_XRAY_VERSION = 'v26.10.31'

export const isWindows = typeof process !== 'undefined' && process.platform === 'win32'
