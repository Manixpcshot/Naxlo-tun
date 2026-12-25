/**
 * Tauri shim for the `window.naxlo` bridge.
 *
 * Implements the exact `NaxloApi` contract from `src/shared/api.ts` on top of
 * Tauri's `invoke`/`listen`, so the React app runs unchanged against the Rust
 * backend. Rust commands fail with a JSON-encoded `{ fa, en }` string; we
 * re-throw the parsed object so renderer code sees precisely what the
 * Electron preload bridge throws.
 */
import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type {
  AppInfo,
  AppUpdateInfo,
  CoreUpdateInfo,
  FetchReportView,
  NaxloApi,
  ProfileConfirmRequest
} from '../../src/shared/api'
import type { Profile, ProfileApplyReport, ProfileList } from '../../src/shared/profiles'
import type { AppState, CoreStatus, LogEntry, ServerView, Settings, StatsPayload, Toast } from '../../src/shared/bridge'

type LString = { fa: string; en: string; tr?: string }

function normalizeError(raw: unknown): LString {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as Partial<LString> | null
      if (parsed && typeof parsed === 'object' && typeof parsed.fa === 'string') {
        return {
          fa: parsed.fa,
          en: typeof parsed.en === 'string' ? parsed.en : parsed.fa,
          tr: typeof parsed.tr === 'string' ? parsed.tr : undefined
        }
      }
    } catch {
      /* not JSON — fall through */
    }
    return { fa: raw, en: raw }
  }
  if (raw && typeof raw === 'object' && 'fa' in raw) {
    const candidate = raw as Partial<LString>
    if (typeof candidate.fa === 'string') {
      return {
        fa: candidate.fa,
        en: typeof candidate.en === 'string' ? candidate.en : candidate.fa,
        tr: typeof candidate.tr === 'string' ? candidate.tr : undefined
      }
    }
  }
  const text = raw instanceof Error ? raw.message : String(raw)
  return { fa: text, en: text }
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args)
  } catch (raw) {
    throw normalizeError(raw)
  }
}

/**
 * Electron's `subscribe` returns its unlisten function synchronously; Tauri's
 * `listen` is async. The cancelled-flag pattern keeps the contract identical.
 */
function subscribe<T>(event: string, listener: (payload: T) => void): () => void {
  let unlisten: UnlistenFn | null = null
  let cancelled = false
  void listen<T>(event, (e) => listener(e.payload)).then((fn) => {
    if (cancelled) fn()
    else unlisten = fn
  })
  return () => {
    cancelled = true
    unlisten?.()
  }
}

/**
 * The Rust edition shares this renderer, so the Firefox VPN surface has to exist here too.
 * Its engine is not implemented on the Rust side yet; every call reports that plainly
 * instead of pretending to succeed, and the page shows the message.
 */
const FPN_UNAVAILABLE = 'Firefox VPN is not available in the Rust build yet'
const fpnUnavailable = <T,>(): Promise<T> => Promise.reject(new Error(FPN_UNAVAILABLE))

const api: NaxloApi = {
  getState: () => call<AppState>('get_state'),
  onState: (listener) => subscribe<AppState>('naxlo-state', listener),

  fpn: {
    signIn: () => fpnUnavailable(),
    submitCode: () => fpnUnavailable(),
    sendUnblockCode: () => fpnUnavailable(),
    browserSignIn: () => fpnUnavailable(),
    cancelSignIn: () => fpnUnavailable(),
    remove: () => fpnUnavailable(),
    setActive: () => fpnUnavailable(),
    reorder: () => fpnUnavailable(),
    refreshServers: () => fpnUnavailable(),
    locations: () => fpnUnavailable(),
    ping: () => fpnUnavailable(),
    exportBackup: () => fpnUnavailable(),
    importBackup: () => fpnUnavailable()
  },

  servers: {
    list: () => call<ServerView[]>('servers_list'),
    select: (id) => call<string>('servers_select', { id }),
    reveal: (id) => call<ServerView>('servers_reveal', { id }),
    remove: (id) => call<number>('servers_remove', { id }),
    clear: () => call<boolean>('servers_clear'),
    test: (id) => call<number | null>('servers_test', { id }),
    pin: (id) => call<string[]>('servers_pin', { id }),
    testAll: () => call<number>('servers_test_all'),
    latency: () => call<Record<string, number | null>>('servers_latency'),
    copyLink: (id) => call<boolean>('clipboard_write_link', { serverId: id })
  },

  subscription: {
    save: (url) => call<FetchReportView>('subscription_save', { url }),
    reveal: (id) => call<string | null>('subscription_reveal', { id }),
    // The Rust handler always answers with an array (same as the Electron ipc
    // handler); the renderer already handles both shapes.
    refresh: (id) => call<FetchReportView[]>('subscription_refresh', { id: id ?? null }),
    remove: (id) => call<boolean>('subscription_remove', { id }),
    clear: () => call<boolean>('subscription_clear'),
    importFile: (filePath?: string | null, password?: string | null) =>
      call<FetchReportView>('subscription_import_file', { filePath: filePath ?? null, password: password ?? null })
  },

  speed: {
    test: () => call<{ mbps: number; bytes: number; ms: number; sizeMb?: number; streams?: number }>('speed_test')
  },

  stats: {
    get: () => call<StatsPayload>('stats_get'),
    clear: () => call<StatsPayload>('stats_clear')
  },

  /**
   * The Rust backend has no traffic sampler and no port-conflict reporting
   * yet, so the shim answers neutrally instead of inventing numbers: no live
   * volume (the Home tile then reads «—»), nothing holding a port, and an
   * honest refusal for the two actions that would need OS access the webview
   * does not have.
   */
  traffic: {
    get: async () => null
  },

  ports: {
    probe: async (port?: number | null, _withHolders?: boolean) => ({
      port: port ?? 10808,
      state: 'free' as const,
      holders: []
    }),
    free: async () => {
      throw {
        fa: 'بستن برنامهٔ اشغال‌کنندهٔ پورت در نسخهٔ Rust پشتیبانی نمی‌شود؛ پورت را دستی تغییر دهید',
        en: 'Closing the process that holds a port is not supported in the Rust edition — change the port manually',
        tr: 'Portu tutan süreci kapatmak Rust sürümünde desteklenmiyor — portu elle değiştirin'
      }
    },
    autoPick: async () => {
      throw {
        fa: 'انتخاب خودکار پورت در نسخهٔ Rust پشتیبانی نمی‌شود؛ پورت را دستی تغییر دهید',
        en: 'Picking a free port automatically is not supported in the Rust edition — change it manually',
        tr: 'Boş portu otomatik seçmek Rust sürümünde desteklenmiyor — elle değiştirin'
      }
    },
    dismiss: async () => true
  },

  connection: {
    connect: (serverId) => call<AppState['connection']>('connect', { serverId: serverId ?? null }),
    disconnect: () => call<AppState['connection']>('disconnect'),
    panic: () => call<boolean>('panic_disconnect')
  },

  settings: {
    get: () => call<Settings>('settings_get'),
    set: (patch) => call<Settings>('settings_set', { patch })
  },

  profiles: {
    list: () => call<ProfileList>('profiles_list'),
    capture: (input) => call<Profile>('profiles_capture', { input }),
    rename: (id, name) => call<Profile>('profiles_rename', { id, name }),
    remove: (id) => call<boolean>('profiles_remove', { id }),
    apply: (id, force) => call<ProfileApplyReport>('profiles_apply', { id, force: force === true }),
    move: (id, direction) => call<ProfileList | null>('profiles_move', { id, direction: direction < 0 ? -1 : 1 }),
    onConfirmRequest: (listener) => subscribe<ProfileConfirmRequest>('naxlo-profile-confirm', listener)
  },

  core: {
    ensure: () => call<CoreStatus>('core_ensure'),
    pick: () => call<CoreStatus>('core_pick'),
    checkUpdate: () => call<CoreUpdateInfo>('core_check_update')
  },

  logs: {
    get: () => call<LogEntry[]>('logs_get'),
    clear: () => call<boolean>('logs_clear'),
    onChange: (listener) => subscribe<LogEntry>('naxlo-log', listener)
  },

  toasts: {
    on: (listener) => subscribe<Toast>('naxlo-toast', listener)
  },

  window: {
    minimize: () => call<boolean>('window_minimize'),
    toggleMaximize: () => call<boolean>('window_toggle_maximize'),
    close: () => call<boolean>('window_close')
  },

  shell: {
    open: (url) => call<boolean>('shell_open', { url })
  },

  app: {
    info: () => call<AppInfo>('app_info'),
    checkUpdate: () => call<AppUpdateInfo>('app_check_update'),
    downloadUpdate: () => call<boolean>('app_download_update'),
    installUpdate: () => call<boolean>('app_install_update'),
    isAdmin: () => call<boolean>('app_is_admin'),
    relaunchElevated: () => call<boolean>('app_relaunch_elevated')
  }
}

/* ------------------------------------------------------- frameless window
   `data-tauri-drag-region` only starts a drag when the press lands on the
   element carrying the attribute itself, so the brand text, the logo and the
   connection hint inside the titlebar were dead zones: most of the Rust
   edition's own titlebar could not move the window. Delegate instead — any
   primary-button press inside `.titlebar` that is not on an interactive
   control starts a native drag, and a double click maximises. Nodes that
   already carry the attribute are left to Tauri's own handler so the drag is
   never requested twice.
*/
function dragTarget(event: MouseEvent): HTMLElement | null {
  const node = event.target as HTMLElement | null
  if (!node || typeof node.closest !== 'function') return null
  if (node.hasAttribute('data-tauri-drag-region')) return null
  if (!node.closest('.titlebar')) return null
  if (node.closest('button, a, input, select, textarea, [role="button"], [data-no-drag]')) return null
  return node
}

window.addEventListener('mousedown', (event) => {
  if (event.button !== 0 || !dragTarget(event)) return
  void getCurrentWindow().startDragging()
})

window.addEventListener('dblclick', (event) => {
  if (!dragTarget(event)) return
  void getCurrentWindow().toggleMaximize()
})

window.__NAXLO_TAURI__ = true
window.naxlo = api
