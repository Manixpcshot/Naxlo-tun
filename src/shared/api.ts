/**
 * The renderer-facing API contract.
 *
 * Implemented in `src/preload/index.ts`, consumed in the renderer through
 * `window.naxlo`. Only masked data crosses this boundary; `servers.reveal()`
 * is the single explicit escape hatch and is used by the "show secret" toggle.
 */
import type { LString } from './i18n'
import type { FpnPing, FpnState } from './fpn'
import type { Profile, ProfileApplyReport, ProfileCapture, ProfileChangeKey, ProfileList } from './profiles'
import type { PortFreeReport, PortProbe } from './ports'
import type { UpdateChannel } from './update'
import type { TrafficSample } from './traffic'
import type {
  AppState,
  CoreStatus,
  LogEntry,
  ServerView,
  Settings,
  StatsPayload,
  Toast
} from './types'

/** The tray asked to apply a profile while connected: the UI has to confirm. */
export interface ProfileConfirmRequest {
  id: string
  changes: ProfileChangeKey[]
}

export interface FetchReportView {
  ok: boolean
  total: number
  supported: number
  merged: number
  error: string | null
  warnings: string[]
  /** The imported file is an encrypted ZIP — ask the user for its password. */
  needPassword?: boolean
  /** The supplied password did not decrypt the archive. */
  wrongPassword?: boolean
  /** Echoed file path so the UI can retry the same file with a password. */
  filePath?: string | null
}

export interface AppInfo {
  version: string
  platform: string
  arch: string
  electron: string
  node: string
  chrome: string
  /** How the vault is protected on this machine. */
  protection: 'safeStorage' | 'aes-256-gcm' | 'none'
  userData: string
  logsDir: string
}

export interface CoreUpdateInfo {
  current: string | null
  latest: string | null
  updateAvailable: boolean
}

export interface AppUpdateInfo {
  current: string
  /** The version being offered (null when there is nothing to offer). */
  latest: string | null
  updateAvailable: boolean
  releaseUrl: string | null
  /** The channel the check honoured. */
  channel: UpdateChannel
  prerelease: boolean
  publishedAt: number | null
  /** This platform's installer, when the feed named one. */
  assetName: string | null
  sizeBytes: number | null
  /** The release notes for the current language, already plain text. */
  notes: string | null
  /** True when a newer release exists but the user skipped exactly that one. */
  skipped: boolean
  checkedAt: number
}

export interface NaxloApi {
  getState(): Promise<AppState>
  onState(listener: (state: AppState) => void): () => void

  servers: {
    list(): Promise<ServerView[]>
    select(id: string): Promise<string>
    reveal(id: string): Promise<ServerView>
    remove(id: string): Promise<number>
    clear(): Promise<boolean>
    test(id: string): Promise<number | null>
    pin(id: string): Promise<string[]>
    testAll(): Promise<number>
    latency(): Promise<Record<string, number | null>>
    copyLink(id: string): Promise<boolean>
  }

  /** Mozilla VPN (Firefox Private Network): accounts, exits and backups. */
  fpn: {
    signIn(email: string, password: string): Promise<FpnState>
    /** Feeds a second factor to an unfinished sign-in. */
    submitCode(code: string, kind?: 'email' | 'totp' | 'unblock' | 'auto'): Promise<FpnState>
    /** Re-sends the "your sign-in was blocked" code. */
    sendUnblockCode(email: string): Promise<boolean>
    /** Opens Mozilla's own sign-in page and captures the session. */
    browserSignIn(): Promise<boolean>
    cancelSignIn(): Promise<void>
    remove(id: string): Promise<FpnState>
    setActive(id: string): Promise<FpnState>
    reorder(ids: string[]): Promise<FpnState>
    refreshServers(force?: boolean): Promise<FpnState>
    /** The exit locations Mozilla currently publishes. */
    locations(): Promise<{ code: string; name: string; recommended: boolean }[]>
    /** Measures every location and pins the fastest. */
    ping(): Promise<FpnPing[]>
    /** Writes the accounts to a file the user picks; null when cancelled. */
    exportBackup(): Promise<string | null>
    /** Reads a backup the user picks; null when cancelled. */
    importBackup(): Promise<{ added: number; replaced: number } | null>
  }

  subscription: {
    /** Add (or re-fetch, if already stored) a subscription and return the report. */
    save(url: string): Promise<FetchReportView>
    /** Explicit user action: returns the real URL so it can be edited. */
    reveal(id: string): Promise<string | null>
    /** Refresh one subscription (by id) or all of them. */
    refresh(id?: string): Promise<FetchReportView | FetchReportView[]>
    remove(id: string): Promise<boolean>
    clear(): Promise<boolean>
    importFile(filePath?: string | null, password?: string | null): Promise<FetchReportView | { imported: number }>
  }

  speed: {
    /** Download-throughput measurement through the local proxy (Mbps). */
    test(): Promise<{ mbps: number; bytes: number; ms: number }>
  }

  stats: {
    /** Usage statistics from the encrypted vault (sessions + speed samples). */
    get(): Promise<StatsPayload>
    clear(): Promise<StatsPayload>
  }

  traffic: {
    /** Live volume of the open session — null while disconnected. */
    get(): Promise<TrafficSample | null>
  }

  ports: {
    /**
     * Re-probe a local port. The conflict dialog calls it when the user says
     * they freed the port by hand, so Naxlo can check before reconnecting
     * instead of failing blindly a second time.
     *
     * `withHolders` additionally names the processes on the port — and costs a
     * console utility call (`netstat`/`tasklist`/`lsof`), so it is only passed
     * by the destructive path, which has to show that list before acting.
     */
    probe(port?: number | null, withHolders?: boolean): Promise<PortProbe>
    /**
     * Close the confirmed holders of a port. The renderer must have shown the
     * user exactly these pids first — main re-reads the holder list and only
     * ever touches pids that were confirmed.
     */
    free(port: number, pids: number[]): Promise<PortFreeReport>
    /** Move Naxlo to the nearest free port; returns the settings that stuck. */
    autoPick(kind: 'socks' | 'http'): Promise<Settings>
    /** «I'll fix it myself» — clears the actionable port error. */
    dismiss(): Promise<boolean>
  }

  connection: {
    connect(serverId?: string): Promise<AppState['connection']>
    disconnect(): Promise<AppState['connection']>
    panic(): Promise<boolean>
  }

  settings: {
    get(): Promise<Settings>
    set(patch: Partial<Settings>): Promise<Settings>
  }

  profiles: {
    list(): Promise<ProfileList>
    /** Snapshot the current settings (and servers) into a new profile. */
    capture(input: ProfileCapture): Promise<Profile>
    rename(id: string, name: LString): Promise<Profile>
    remove(id: string): Promise<boolean>
    /**
     * Apply a profile. Without `force` a profile that would rebuild a live
     * tunnel comes back as `needsConfirm` instead of being applied.
     */
    apply(id: string, force?: boolean): Promise<ProfileApplyReport>
    /**
     * Move a profile one slot up (`-1`) or down (`1`). The list order is what
     * the tray submenu and Ctrl+Shift+1..9 read, so this reassigns the
     * shortcuts. `null` means it was already at that end.
     */
    move(id: string, direction: -1 | 1): Promise<ProfileList | null>
    /** Tray-initiated applies surface here so the UI can ask first. */
    onConfirmRequest(listener: (request: ProfileConfirmRequest) => void): () => void
  }

  core: {
    ensure(): Promise<CoreStatus>
    pick(): Promise<CoreStatus>
    checkUpdate(): Promise<CoreUpdateInfo>
  }

  logs: {
    get(): Promise<LogEntry[]>
    clear(): Promise<boolean>
    onChange(listener: (entry: LogEntry) => void): () => void
  }

  toasts: {
    on(listener: (toast: Toast) => void): () => void
  }

  window: {
    minimize(): Promise<boolean>
    toggleMaximize(): Promise<boolean>
    close(): Promise<boolean>
  }

  shell: {
    open(url: string): Promise<boolean>
  }

  app: {
    info(): Promise<AppInfo>
    checkUpdate(): Promise<AppUpdateInfo>
    /** Start (or resume) the download of the update that was offered. */
    downloadUpdate(): Promise<boolean>
    /** Quit and run the staged installer (relaunches the app). */
    installUpdate(): Promise<boolean>
    /** True when the app runs with administrator rights (needed for TUN mode). */
    isAdmin(): Promise<boolean>
    /** Relaunch the app elevated through UAC so TUN mode can run; this instance exits. */
    relaunchElevated(): Promise<boolean>
  }
}
