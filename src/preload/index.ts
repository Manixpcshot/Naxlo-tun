/**
 * Preload bridge.
 *
 * `sandbox: true` + `contextIsolation: true`: the renderer only ever sees the
 * frozen object exposed here, and every response envelope from the main
 * process is unwrapped into a normal promise rejection.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type AppState, type LogEntry, type Toast } from '../shared/bridge'
import type { NaxloApi, ProfileConfirmRequest } from '../shared/api'

type Envelope<T> = { ok: true; data: T } | { ok: false; error: { fa: string; en: string; tr?: string } }

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, ...args)) as Envelope<T>
  if (result && result.ok === false) {
    // Thrown as a plain { fa, en } object so the renderer can render the
    // message in the active language.
    throw result.error
  }
  return (result as { data: T }).data
}

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => {
    ipcRenderer.removeListener(channel, wrapped)
  }
}

const api: NaxloApi = {
  getState: () => invoke<AppState>(IPC.stateGet),
  onState: (listener) => subscribe<AppState>(IPC.stateChanged, listener),

  servers: {
    list: () => invoke(IPC.serversList),
    select: (id) => invoke(IPC.serversSelect, id),
    reveal: (id) => invoke(IPC.serversReveal, id),
    remove: (id) => invoke(IPC.serversRemove, id),
    clear: () => invoke(IPC.serversClear),
    test: (id) => invoke(IPC.serversTest, id),
    pin: (id) => invoke(IPC.serversPin, id),
    testAll: () => invoke(IPC.serversTestAll),
    latency: () => invoke(IPC.serversLatency),
    copyLink: (id) => invoke(IPC.clipboardWrite, { kind: 'link', serverId: id })
  },

  subscription: {
    save: (url) => invoke(IPC.subscriptionSave, url),
    reveal: (id) => invoke<string | null>(IPC.subscriptionReveal, id),
    refresh: (id?) => invoke(IPC.subscriptionRefresh, id),
    remove: (id) => invoke(IPC.subscriptionRemove, id),
    clear: () => invoke(IPC.subscriptionClear),
    importFile: (filePath?: string | null, password?: string | null) =>
      invoke(IPC.subscriptionImportFile, filePath ?? null, password ?? null)
  },

  speed: {
    test: () => invoke(IPC.speedTest)
  },

  stats: {
    get: () => invoke(IPC.statsGet),
    clear: () => invoke(IPC.statsClear)
  },

  traffic: {
    get: () => invoke(IPC.trafficGet)
  },

  ports: {
    probe: (port?: number | null, withHolders?: boolean) =>
      invoke(IPC.portsProbe, port ?? null, withHolders === true),
    free: (port: number, pids: number[]) => invoke(IPC.portsFree, port, pids),
    autoPick: (kind: 'socks' | 'http') => invoke(IPC.portsAutoPick, kind),
    dismiss: () => invoke(IPC.portIssueDismiss)
  },

  connection: {
    connect: (serverId) => invoke(IPC.connect, serverId),
    disconnect: () => invoke(IPC.disconnect),
    panic: () => invoke(IPC.panic)
  },

  fpn: {
    signIn: (email, password) => invoke(IPC.fpnSignIn, email, password),
    submitCode: (code, kind) => invoke(IPC.fpnCode, code, kind),
    sendUnblockCode: (email) => invoke(IPC.fpnUnblock, email),
    browserSignIn: () => invoke(IPC.fpnBrowserSignIn),
    cancelSignIn: () => invoke(IPC.fpnCancelSignIn),
    remove: (id) => invoke(IPC.fpnRemove, id),
    setActive: (id) => invoke(IPC.fpnSetActive, id),
    reorder: (ids) => invoke(IPC.fpnReorder, ids),
    refreshServers: (force) => invoke(IPC.fpnRefreshServers, force),
    locations: () => invoke(IPC.fpnLocations),
    ping: () => invoke(IPC.fpnPing),
    exportBackup: () => invoke(IPC.fpnExportBackup),
    importBackup: () => invoke(IPC.fpnImportBackup)
  },

  settings: {
    get: () => invoke(IPC.settingsGet),
    set: (patch) => invoke(IPC.settingsSet, patch)
  },

  profiles: {
    list: () => invoke(IPC.profilesList),
    capture: (input) => invoke(IPC.profilesCapture, input),
    rename: (id, name) => invoke(IPC.profilesRename, id, name),
    remove: (id) => invoke(IPC.profilesRemove, id),
    apply: (id, force) => invoke(IPC.profilesApply, id, force === true),
    move: (id, direction) => invoke(IPC.profilesMove, id, direction < 0 ? -1 : 1),
    onConfirmRequest: (listener) => subscribe<ProfileConfirmRequest>(IPC.profilesConfirm, listener)
  },

  core: {
    ensure: () => invoke(IPC.coreEnsure),
    pick: () => invoke(IPC.corePick),
    checkUpdate: () => invoke(IPC.coreCheckUpdate)
  },

  logs: {
    get: () => invoke<LogEntry[]>(IPC.logsGet),
    clear: () => invoke(IPC.logsClear),
    onChange: (listener) => subscribe<LogEntry>(IPC.logsChanged, listener)
  },

  toasts: {
    on: (listener) => subscribe<Toast>(IPC.toast, listener)
  },

  window: {
    minimize: () => invoke(IPC.windowMinimize),
    toggleMaximize: () => invoke(IPC.windowMaximize),
    close: () => invoke(IPC.windowClose)
  },

  shell: {
    open: (url) => invoke(IPC.shellOpen, url)
  },

  app: {
    info: () => invoke(IPC.appInfo),
    checkUpdate: () => invoke(IPC.appUpdate),
    downloadUpdate: () => invoke(IPC.appDownloadUpdate),
    installUpdate: () => invoke(IPC.appInstallUpdate),
    isAdmin: () => invoke(IPC.appIsAdmin),
    relaunchElevated: () => invoke(IPC.appRelaunchElevated)
  }
}

contextBridge.exposeInMainWorld('naxlo', api)
