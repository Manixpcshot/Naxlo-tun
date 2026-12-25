/**
 * Renderer store.
 *
 * Wraps `window.naxlo`, keeps the app state / settings / server list in sync
 * and turns every main-process error into a toast so no failure is silent.
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type {
  AppState,
  LString,
  LogEntry,
  Profile,
  ProfileApplyReport,
  ProfileCapture,
  ProfileList,
  ServerView,
  Settings,
  Toast
} from '@shared/bridge'
import type { ProfileConfirmRequest } from '@shared/api'
import { DEFAULT_SETTINGS, THEME_STORAGE_KEY, isLString, normaliseSettings, themeKind, themeMeta } from '@shared/bridge'
import { L } from '@shared/i18n'
import { FPN_EMPTY_STATE } from '@shared/bridge'
import type { AppInfo } from '@shared/api'

const EMPTY_STATE: AppState = {
  connection: 'idle',
  serversRevision: 0,
  selectedServerId: null,
  activeServerId: null,
  activeSubscriptionId: null,
  activeServerName: null,
  activeServerAddressMasked: null,
  socksPort: 10808,
  httpPort: 10809,
  systemProxyEnabled: true,
  systemProxyApplied: false,
  startedAt: null,
  lastError: null,
  latencyMs: null,
  sessionTraffic: null,
  portIssue: null,
  identity: null,
  update: {
    checking: false,
    downloading: false,
    progress: null,
    availableVersion: null,
    downloadedVersion: null,
    error: null,
    ready: false,
    lastCheckedAt: null,
    releaseUrl: null,
    notes: null,
    sizeBytes: null,
    publishedAt: null,
    prerelease: false,
    totalBytes: null,
    transferredBytes: null,
    bytesPerSecond: null
  },
  core: {
    ready: false,
    path: null,
    version: null,
    source: null,
    downloading: false,
    progress: null,
    error: null
  },
  subscriptions: [],
  fpn: FPN_EMPTY_STATE
}

const EMPTY_PROFILES: ProfileList = { profiles: [], activeId: null }

interface StoreShape {
  ready: boolean
  state: AppState
  settings: Settings
  servers: ServerView[]
  info: AppInfo | null
  logs: LogEntry[]
  toasts: Toast[]
  busy: boolean
  /** Saved connection profiles + which one was applied last. */
  profiles: ProfileList
  /** A profile apply that would rebuild a live tunnel, waiting for an answer. */
  pendingProfile: ProfileConfirmRequest | null
  reloadProfiles: () => Promise<void>
  captureProfile: (input: ProfileCapture) => Promise<Profile | undefined>
  renameProfile: (id: string, name: LString) => Promise<Profile | undefined>
  removeProfile: (id: string) => Promise<boolean | undefined>
  applyProfile: (id: string, force?: boolean) => Promise<ProfileApplyReport | undefined>
  /** Reorder the list — the tray submenu and Ctrl+Shift+1..9 follow it. */
  moveProfile: (id: string, direction: -1 | 1) => Promise<ProfileList | null | undefined>
  setPendingProfile: (request: ProfileConfirmRequest | null) => void
  reloadServers: () => Promise<void>
  reloadSettings: () => Promise<void>
  saveSettings: (patch: Partial<Settings>) => Promise<void>
  pushToast: (toast: Omit<Toast, 'id'>) => void
  /** Human-readable form of a bridge rejection (bilingual payload or plain). */
  errorText: (error: unknown) => string | LString
  dismissToast: (id: string) => void
  clearLogs: () => Promise<void>
  /** Run a bridge call, surface failures as a toast, and return the value. */
  run: <T>(task: () => Promise<T>, errorTitle?: string | LString) => Promise<T | undefined>
}

const StoreContext = createContext<StoreShape | null>(null)

export function StoreProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [ready, setReady] = useState(false)
  const [state, setState] = useState<AppState>(EMPTY_STATE)
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [servers, setServers] = useState<ServerView[]>([])
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [toasts, setToasts] = useState<Toast[]>([])
  const [busy, setBusy] = useState(false)
  const [profiles, setProfiles] = useState<ProfileList>(EMPTY_PROFILES)
  const [pendingProfile, setPendingProfile] = useState<ProfileConfirmRequest | null>(null)
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  const pushToast = useCallback((toast: Omit<Toast, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }])
    timers.current[id] = setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
      delete timers.current[id]
    }, toast.kind === 'error' ? 9000 : 5200)
  }, [])

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
    if (timers.current[id]) {
      clearTimeout(timers.current[id])
      delete timers.current[id]
    }
  }, [])

  const reloadServers = useCallback(async () => {
    try {
      setServers(await window.naxlo.servers.list())
    } catch {
      /* surfaced elsewhere */
    }
  }, [])

  const reloadSettings = useCallback(async () => {
    try {
      setSettings(normaliseSettings(await window.naxlo.settings.get()))
    } catch {
      /* ignore */
    }
  }, [])

  const saveSettings = useCallback(async (patch: Partial<Settings>) => {
    setSettings(normaliseSettings(await window.naxlo.settings.set(patch)))
  }, [])

  const errorText = useCallback((error: unknown): string | LString => {
    if (isLString(error)) return error
    if (error instanceof Error) return error.message
    if (typeof error === 'string') return error
    return String(error)
  }, [])

  const run = useCallback(
    async <T,>(task: () => Promise<T>, errorTitle: string | LString = L('خطا', 'Error', 'Hata')): Promise<T | undefined> => {
      setBusy(true)
      try {
        return await task()
      } catch (err) {
        pushToast({ kind: 'error', title: errorTitle, message: errorText(err) })
        return undefined
      } finally {
        setBusy(false)
      }
    },
    [pushToast, errorText]
  )

  /* ------------------------------------------------------- profiles */

  const reloadProfiles = useCallback(async () => {
    try {
      setProfiles(await window.naxlo.profiles.list())
    } catch {
      /* surfaced elsewhere */
    }
  }, [])

  const captureProfile = useCallback(
    async (input: ProfileCapture) =>
      run(async () => {
        const profile = await window.naxlo.profiles.capture(input)
        await reloadProfiles()
        return profile
      }),
    [run, reloadProfiles]
  )

  const renameProfile = useCallback(
    async (id: string, name: LString) =>
      run(async () => {
        const profile = await window.naxlo.profiles.rename(id, name)
        await reloadProfiles()
        return profile
      }),
    [run, reloadProfiles]
  )

  const removeProfile = useCallback(
    async (id: string) =>
      run(async () => {
        const removed = await window.naxlo.profiles.remove(id)
        await reloadProfiles()
        return removed
      }),
    [run, reloadProfiles]
  )

  /**
   * Apply a profile. A profile that would rebuild a live tunnel comes back
   * asking first, so the caller never has to know whether one is running.
   */
  const applyProfile = useCallback(
    async (id: string, force?: boolean) =>
      run(async () => {
        const report = await window.naxlo.profiles.apply(id, force)
        if (report.applied) {
          setSettings(normaliseSettings(report.settings ?? (await window.naxlo.settings.get())))
          await reloadProfiles()
        } else if (report.needsConfirm) {
          setPendingProfile({ id, changes: report.changes })
        }
        return report
      }),
    [run, reloadProfiles]
  )

  /**
   * Move a profile one slot up or down. The backend answers with the whole
   * renumbered list, so no local bookkeeping is needed (and none is done: the
   * stored order is the truth, not a copy of it).
   */
  const moveProfile = useCallback(
    async (id: string, direction: -1 | 1) =>
      run(async () => {
        const list = await window.naxlo.profiles.move(id, direction)
        if (list) setProfiles(list)
        return list
      }),
    [run]
  )

  const clearLogs = useCallback(async () => {
    await window.naxlo.logs.clear()
    setLogs([])
  }, [])

  /* Initial load + subscriptions */
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const [initialState, initialSettings, initialServers, appInfo, initialLogs, initialProfiles] =
          await Promise.all([
            window.naxlo.getState(),
            window.naxlo.settings.get(),
            window.naxlo.servers.list(),
            window.naxlo.app.info(),
            window.naxlo.logs.get(),
            // A backend without profiles must not stop the app from booting.
            window.naxlo.profiles.list().catch(() => EMPTY_PROFILES)
          ])
        if (cancelled) return
        setState(initialState)
        setSettings(normaliseSettings(initialSettings))
        setServers(initialServers)
        setInfo(appInfo)
        setProfiles(initialProfiles)
        setLogs(initialLogs.slice(-400))
        setReady(true)
      } catch {
        setReady(true)
      }
    })()

    const offState = window.naxlo.onState((next) => setState(next))
    const offToast = window.naxlo.toasts.on((toast) => {
      const id = toast.id
      setToasts((prev) => [...prev.slice(-3), toast])
      timers.current[id] = setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
        delete timers.current[id]
      }, toast.kind === 'error' ? 9000 : 5200)
    })
    const offLog = window.naxlo.logs.onChange((entry) => {
      setLogs((prev) => (prev.length > 600 ? [...prev.slice(-500), entry] : [...prev, entry]))
    })
    // The tray can ask to apply a profile; the window has to be the one that
    // confirms it, because rebuilding a live tunnel is not a silent act.
    const offProfileConfirm = window.naxlo.profiles.onConfirmRequest((request) => setPendingProfile(request))

    return () => {
      cancelled = true
      offState()
      offToast()
      offLog()
      offProfileConfirm()
      Object.values(timers.current).forEach(clearTimeout)
      timers.current = {}
    }
  }, [])

  /* Refetch the server list whenever the vault revision changes */
  const revision = state.serversRevision
  useEffect(() => {
    if (!ready) return
    void reloadServers()
  }, [revision, ready, reloadServers])

  /* Keep the theme, accent + reduced-motion attributes in sync with the DOM.
     `data-theme` picks the surface palette, `data-kind` pulls in the shared
     light/dark component overrides, and an unknown id (a vault written by a
     newer build) falls back to the signature dark theme. */
  useEffect(() => {
    const theme = themeMeta(settings.theme)
    document.documentElement.dataset.theme = theme.id
    document.documentElement.dataset.kind = themeKind(theme.id)
    document.documentElement.dataset.accent = settings.accent
    document.documentElement.classList.toggle('reduce-motion', settings.reduceMotion)
    // Mirror the choice for the next cold start: a webview paints its window
    // before this bundle has run, and the shell's pre-paint script can only
    // read what was written synchronously.
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme.id)
    } catch {
      /* private mode / a locked profile: the default colour simply stays */
    }
  }, [settings.theme, settings.accent, settings.reduceMotion])

  /* A hidden window must not keep animating. Electron runs with
     backgroundThrottling disabled, so the blurred aurora layers used to be
     repainted forever while the app sat minimised or in the tray. */
  useEffect(() => {
    const sync = (): void => {
      document.documentElement.classList.toggle('is-hidden', document.visibilityState === 'hidden')
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [])

  const value = useMemo<StoreShape>(
    () => ({
      ready,
      state,
      settings,
      servers,
      info,
      logs,
      toasts,
      busy,
      profiles,
      pendingProfile,
      reloadServers,
      reloadSettings,
      saveSettings,
      reloadProfiles,
      captureProfile,
      renameProfile,
      removeProfile,
      applyProfile,
      moveProfile,
      setPendingProfile,
      pushToast,
      dismissToast,
      clearLogs,
      run,
      errorText
    }),
    [
      ready,
      state,
      settings,
      servers,
      info,
      logs,
      toasts,
      busy,
      profiles,
      pendingProfile,
      reloadServers,
      reloadSettings,
      saveSettings,
      reloadProfiles,
      captureProfile,
      renameProfile,
      removeProfile,
      applyProfile,
      moveProfile,
      pushToast,
      dismissToast,
      clearLogs,
      run,
      errorText
    ]
  )

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore(): StoreShape {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore must be used inside <StoreProvider>')
  return ctx
}
