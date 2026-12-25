/**
 * IPC surface.
 *
 * Every handler returns an envelope so the renderer never has to guess whether
 * a rejection was a bug or an expected failure. Sensitive values are masked
 * before they cross the bridge; `serversReveal` is the single, explicit
 * exception and it is guarded by a user action.
 */
import { BrowserWindow, app, clipboard, dialog, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import { IPC, type LogEntry, type LString, type ServerView, type Settings } from '../shared/bridge'
import type { ProfileConfirmRequest } from '../shared/api'
import {
  profileChanges,
  profileNeedsReconnect,
  profilePatch,
  pruneServerIds,
  type ProfileApplyReport,
  type ProfileCapture
} from '../shared/profiles'
import { AppError, L, pickL, toLString } from '../shared/i18n'
import { clampPort } from '../shared/settings'
import { getState, patchState, setSubscriptionFetching, syncSubscriptions, toast, toServerView } from './state'
import { getSettings, loadSettings, updateSettings } from './lib/settings'
import {
  captureProfile,
  findProfile,
  getProfiles,
  markProfileApplied,
  moveProfile,
  removeProfile,
  renameProfile
} from './lib/profiles'
import { getVault, persistNow, replaceServers, updateVault, vaultEncryptionKind, wipeVault } from './lib/secretStore'
import { log, getLogs, clearLogs, onLog, setLogLevel } from './lib/logger'
import { redact, registerSecret, clearSecrets } from './lib/redact'
import { refreshFileSubscription, refreshSubscription, subscriptionIdFor, type FetchReport } from './lib/subscription'
import { runSpeedTest } from './lib/net'
import { applyThemeWindowIcon } from './lib/themeChrome'
import { clearStats, getStats, recordSpeed } from './lib/stats'
import { currentTraffic, resetTraffic } from './lib/traffic'
import { findPortHolders, killHolders, pickFreePort, probePort } from './lib/ports'
import { manager } from './lib/xray/manager'
import { fpn } from './lib/fpn/engine'
import { closeSignIn, openBrowserSignIn } from './lib/fpn/browserSignIn'
import { availableLocations } from './lib/fpn/servers'
import { restoreSystemProxy } from './lib/systemProxy'
import { pickBestServer } from './lib/autoselect'
import { AUTO_SERVER_ID } from '../shared/bridge'
import { rebuildMenu, refreshTrayIcon, setProfileSelectHandler, showWindow } from './tray'
import { runtime } from './runtime'
import { isAllowedExternalUrl } from './window'
import { purgeDownloadedCores } from './lib/xray/core'
import {
  applyUpdaterSettings,
  downloadUpdate,
  installNow,
  runUpdateCheck,
  syncUpdateSchedule
} from './lib/updater'
import { isAdmin, relaunchElevated } from './lib/elevate'

const SCOPE = 'ipc'

type Envelope<T> = { ok: true; data: T } | { ok: false; error: LString }

const ok = <T>(data: T): Envelope<T> => ({ ok: true, data })
const fail = (error: unknown): Envelope<never> => {
  const localized = toLString(error)
  return {
    ok: false,
    error: {
      fa: redact(localized.fa),
      en: redact(localized.en),
      ...(localized.tr ? { tr: redact(localized.tr) } : {})
    }
  }
}

function handle<T>(channel: string, fn: (...args: any[]) => Promise<T> | T): void {
  ipcMain.handle(channel, async (_event, ...args: any[]) => {
    try {
      return ok(await fn(...args))
    } catch (err) {
      log.error(SCOPE, `handler failed on ${channel}`, err)
      return fail(err)
    }
  })
}

export function registerIpc(getWindow: () => BrowserWindow | null): void {
  /* ------------------------------------------------------------- state */
  handle(IPC.stateGet, () => getState())
  handle(IPC.appInfo, () => ({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    node: process.versions.node,
    chrome: process.versions.chrome,
    protection: vaultEncryptionKind(),
    userData: app.getPath('userData'),
    logsDir: join(app.getPath('userData'), 'logs')
  }))

  // One entry point: ask GitHub, apply the user's policy (channel, skipped
  // version), publish the answer in app state, and start the download only when
  // the user asked for that to happen by itself.
  handle(IPC.appUpdate, () => runUpdateCheck('manual'))
  handle(IPC.appDownloadUpdate, () => downloadUpdate())
  handle(IPC.appInstallUpdate, () => {
    installNow()
    return true
  })
  handle(IPC.appIsAdmin, () => isAdmin())
  handle(IPC.appRelaunchElevated, async () => {
    // Never leave a running tunnel (and its system proxy) behind: the old
    // instance exits right after the elevated one spawns.
    if (manager.isConnected) await manager.disconnect('tun-relaunch')
    const relaunched = await relaunchElevated()
    if (!relaunched) {
      throw new AppError(
        L('پنجرهٔ UAC تأیید نشد؛ برنامه در حالت فعلی باز می‌ماند', 'The UAC prompt was dismissed — staying in the current instance')
      )
    }
    return true
  })

  /* ----------------------------------------------------------- servers */
  handle(IPC.serversList, () => listServers(false))
  handle(IPC.serversReveal, (id: string) => {
    const server = getVault().servers.find((s) => s.id === id)
    if (!server) throw new AppError(L('سرور پیدا نشد', 'Server not found'))
    log.info(SCOPE, 'user revealed sensitive fields for one server')
    return toServerView(server, true)
  })
  handle(IPC.serversSelect, (id: string) => {
    const server = getVault().servers.find((s) => s.id === id)
    if (!server) throw new AppError(L('سرور پیدا نشد', 'Server not found'))
    updateVault({ selectedServerId: id })
    patchState({ selectedServerId: id })
    return id
  })
  handle(IPC.serversRemove, async (id: string) => {
    const vault = getVault()
    const target = vault.servers.find((s) => s.id === id)
    if (target && manager.isConnected && getState().activeServerId === id) {
      await manager.disconnect('server-removed')
    }
    const servers = vault.servers.filter((s) => s.id !== id)
    const selectedServerId =
      vault.selectedServerId === id
        ? (servers.find((s) => s.supported)?.id ?? servers[0]?.id ?? null)
        : vault.selectedServerId
    updateVault({ servers, selectedServerId })
    patchState({ selectedServerId })
    syncSubscriptionCounts()
    return servers.length
  })
  handle(IPC.serversClear, async () => {
    if (manager.isConnected) await manager.disconnect('servers-cleared')
    updateVault({ servers: [], selectedServerId: null })
    patchState({ selectedServerId: null })
    syncSubscriptionCounts()
    return true
  })
  handle(IPC.serversPin, (id: string) => {
    const vault = getVault()
    const pinned = vault.pinned.includes(id)
      ? vault.pinned.filter((entry) => entry !== id)
      : [...vault.pinned, id]
    updateVault({ pinned })
    log.info(SCOPE, `server pin toggled (${pinned.includes(id) ? 'pinned' : 'unpinned'})`)
    return pinned
  })

  handle(IPC.panic, () => panicNow())

  handle(IPC.serversTest, async (id: string) => manager.testServer(id))
  handle(IPC.serversTestAll, async () => manager.testAll())
  handle(IPC.serversLatency, () =>
    getVault().servers.reduce<Record<string, number | null>>((acc, s) => {
      acc[s.id] = s.latencyMs
      return acc
    }, {})
  )

  /* ------------------------------------------------------ subscription */
  handle(IPC.subscriptionSave, async (url: string) => {
    const trimmed = (url ?? '').trim()
    if (!trimmed) throw new AppError(L('لینک اشتراک خالی است', 'Subscription URL is empty'))
    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      throw new AppError(
        L('لینک اشتراک معتبر نیست (باید با http:// یا https:// شروع شود)', 'Invalid subscription URL (must start with http:// or https://)')
      )
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new AppError(L('فقط لینک‌های http و https پشتیبانی می‌شوند', 'Only http and https links are supported'))
    }
    const id = subscriptionIdFor(trimmed)
    registerSecret(trimmed, 'subscription')
    const vault = getVault()
    if (!vault.subscriptions.some((sub) => sub.id === id)) {
      updateVault({
        subscriptions: [
          ...vault.subscriptions,
          { id, url: trimmed, name: null, userinfo: null, updatedAt: null, lastError: null }
        ]
      })
    }
    return refreshOne(id)
  })

  handle(IPC.subscriptionRefresh, async (id?: string) => {
    const vault = getVault()
    const targets = id ? vault.subscriptions.filter((sub) => sub.id === id) : vault.subscriptions
    if (targets.length === 0) {
      throw new AppError(L('ابتدا یک اشتراک اضافه کنید', 'Add a subscription first'))
    }
    const reports: FetchReport[] = []
    let firstError: unknown = null
    for (const target of targets) {
      try {
        reports.push(await refreshOne(target.id))
      } catch (err) {
        firstError = firstError ?? err
      }
    }
    if (firstError && (Boolean(id) || reports.length === 0)) throw firstError
    return reports
  })

  handle(IPC.subscriptionRemove, async (id: string) => {
    const vault = getVault()
    const owned = vault.servers.filter((server) => server.subscriptionId === id)
    if (manager.isConnected && owned.some((server) => server.id === getState().activeServerId)) {
      await manager.disconnect('subscription-removed')
    }
    const remaining = vault.servers.filter((server) => server.subscriptionId !== id)
    updateVault({
      subscriptions: vault.subscriptions.filter((sub) => sub.id !== id),
      selectedServerId:
        vault.selectedServerId && remaining.some((server) => server.id === vault.selectedServerId)
          ? vault.selectedServerId
          : (remaining.find((server) => server.supported)?.id ?? null)
    })
    replaceServers(remaining)
    syncSubscriptions()
    rebuildMenu()
    log.info(SCOPE, `subscription removed with ${owned.length} configs`)
    return true
  })

  handle(IPC.subscriptionReveal, (id: string) => {
    const entry = getVault().subscriptions.find((sub) => sub.id === id)
    log.info(SCOPE, 'user revealed a stored subscription source (value not logged)')
    return entry?.filePath ?? entry?.url ?? null
  })

  handle(IPC.speedTest, async () => {
    if (!manager.isConnected) {
      throw new AppError(L('برای تست سرعت ابتدا متصل شوید', 'Connect first to run a speed test'))
    }
    const state = getState()
    // Adaptive, speedtest.net-style: probe → ladder size → parallel streams,
    // steady-state rate. Bases in order: our own site (never rate-limited),
    // Cloudflare, tele2 mirror.
    const result = await runSpeedTest('127.0.0.1', state.httpPort)
    if (result.ok && result.ms > 0) {
      recordSpeed(result.mbps, result.ms)
      return { mbps: result.mbps, bytes: result.bytes, ms: result.ms, sizeMb: result.sizeMb, streams: result.streams }
    }
    throw new AppError(
      L('تست سرعت ناموفق بود؛ سرورهای اندازه‌گیری در دسترس نیستند', 'Speed test failed — measurement servers are unreachable')
    )
  })

  handle(IPC.statsGet, async () => getStats())

  handle(IPC.statsClear, async () => {
    const cleared = clearStats()
    // The open session's volume must start over too, or the next heartbeat
    // would write pre-clear bytes straight back into the vault.
    resetTraffic()
    return cleared
  })

  /* ------------------------------------------------- session traffic + ports */

  handle(IPC.trafficGet, async () => currentTraffic())

  /**
   * Re-probe a port: the renderer asks after the user freed it by hand.
   *
   * `withHolders` is opt-in because naming a holder runs a console utility
   * (`netstat`/`tasklist` or `lsof`); the dialog only asks for it when the user
   * has chosen the destructive action and there is a list to confirm.
   */
  handle(IPC.portsProbe, async (port?: number | null, withHolders?: boolean | null) => {
    const settings = getSettings()
    const target = clampPort(port ?? settings.socksPort, settings.socksPort)
    const probe = await probePort(settings.listenAddress, target)
    if (withHolders && probe.state !== 'free') probe.holders = await findPortHolders(target)
    return probe
  })

  /**
   * Close the processes holding a port. Only reached after the renderer
   * listed them and the user confirmed, and only for the pids that list
   * contained — the handler re-reads the holders instead of trusting the
   * renderer, then filters to the confirmed pids. Our own pid and the running
   * core are refused by `isSafeToKill` whatever the caller asks for.
   */
  handle(IPC.portsFree, async (port?: number | null, pids?: number[] | null) => {
    const settings = getSettings()
    const issue = getState().portIssue
    const target = clampPort(port ?? issue?.port ?? settings.socksPort, settings.socksPort)
    const confirmed = new Set((pids ?? []).filter((pid) => Number.isInteger(pid) && pid > 1))
    const holders = (await findPortHolders(target)).filter((holder) => confirmed.has(holder.pid))
    if (holders.length === 0) {
      throw new AppError(
        L(
          'برنامهٔ اشغال‌کنندهٔ این پورت پیدا نشد؛ احتمالاً خودش بسته شده یا با این دسترسی دیدنی نیست',
          'No process holding this port was found — it may have closed already, or it is not visible without elevation',
          'Bu portu tutan bir süreç bulunamadı — kapanmış olabilir veya yönetici olmadan görünmüyordur'
        )
      )
    }
    const protectedPids = manager.corePid ? [manager.corePid] : []
    const report = await killHolders(holders, protectedPids)
    if (report.killed.length === 0) {
      throw new AppError(
        L(
          'بستن برنامه ناموفق بود؛ می‌توانید پورت آزاد دیگری انتخاب کنید',
          'The process could not be closed — you can pick a free port instead',
          'Süreç kapatılamadı — bunun yerine boş bir port seçebilirsiniz'
        )
      )
    }
    // The port may still be in TIME_WAIT-free limbo for a moment; the caller
    // reconnects, which re-probes and reports honestly if it is still taken.
    patchState({ portIssue: null })
    return {
      killed: report.killed.map((holder) => ({ pid: holder.pid, name: holder.name })),
      failed: report.failed.map((holder) => ({ pid: holder.pid, name: holder.name })),
      refused: report.refused.map((holder) => ({ pid: holder.pid, name: holder.name }))
    }
  })

  /** Move Naxlo to the nearest free port and remember it. */
  handle(IPC.portsAutoPick, async (kind?: 'socks' | 'http' | null) => {
    const settings = getSettings()
    const which = kind === 'http' ? 'http' : 'socks'
    const current = which === 'http' ? settings.httpPort : settings.socksPort
    const other = which === 'http' ? settings.socksPort : settings.httpPort
    const free = await pickFreePort(settings.listenAddress, current, [other])
    if (!free) {
      throw new AppError(
        L('پورت آزادی پیدا نشد', 'No free port was found', 'Boş bir port bulunamadı')
      )
    }
    log.info(SCOPE, `${which} port moved ${current} → ${free}`)
    return applySettingsPatch(which === 'http' ? { httpPort: free } : { socksPort: free })
  })

  /** «I'll handle it myself» — drop the actionable error from the UI. */
  handle(IPC.portIssueDismiss, async () => {
    patchState({ portIssue: null })
    return true
  })

  handle(IPC.subscriptionClear, async () => {
    if (manager.isConnected) await manager.disconnect('subscription-cleared')
    wipeVault()
    clearSecrets()
    syncSubscriptions()
    patchState({ activeServerId: null, activeServerName: null, activeServerAddressMasked: null })
    log.info(SCOPE, 'vault wiped by user request')
    return true
  })

  handle(IPC.subscriptionImportFile, async (filePath?: string | null, password?: string | null) => {
    let target = filePath ?? null
    if (!target) {
      const win = getWindow()
      const lang = getSettings().language
      const result = await dialog.showOpenDialog(win ?? undefined!, {
        // Native dialogs are drawn by the OS, so they need a plain string in
        // the language the user picked — not an LString.
        title: pickL(L('انتخاب فایل کانفیگ', 'Choose a config file', 'Yapılandırma dosyası seç'), lang),
        buttonLabel: pickL(L('افزودن', 'Add', 'Ekle'), lang),
        properties: ['openFile'],
        filters: [
          { name: 'Config / archive', extensions: ['txt', 'text', 'conf', 'json', 'sub', 'zip'] },
          { name: 'All files', extensions: ['*'] }
        ]
      })
      if (result.canceled || !result.filePaths[0]) return { imported: 0 }
      target = result.filePaths[0]
    }
    const report = await refreshFileSubscription(target, password ?? null)
    syncSubscriptions()
    rebuildMenu()
    return report
  })

  /* --------------------------------------------------------- connection */
  handle(IPC.connect, async (serverId?: string) => {
    let target = serverId ?? getVault().selectedServerId ?? undefined
    if (target === AUTO_SERVER_ID) {
      const best = pickBestServer(getVault().servers)
      if (!best) throw new AppError(L('سرور پشتیبانی‌شده‌ای برای انتخاب خودکار وجود ندارد', 'No supported server is available for auto selection'))
      log.info(SCOPE, `auto selection picked ${best.name}`)
      toast('info', L(`انتخاب خودکار: ${best.name}`, `Auto-picked: ${best.name}`, `Otomatik seçildi: ${best.name}`))
      target = best.id
    }
    await manager.connect(target)
    rebuildMenu()
    return getState().connection
  })
  handle(IPC.disconnect, async () => {
    await manager.disconnect()
    rebuildMenu()
    return getState().connection
  })

  /* ------------------------------------------------- Mozilla VPN (FPN) */

  handle(IPC.fpnSignIn, async (email: string, password: string) => {
    const state = await fpn.signIn(String(email ?? ''), String(password ?? ''))
    rebuildMenu()
    return state
  })
  handle(IPC.fpnCode, async (code: string, kind?: 'email' | 'totp' | 'unblock' | 'auto') => {
    const state = await fpn.submitCode(String(code ?? ''), kind ?? 'auto')
    rebuildMenu()
    return state
  })
  handle(IPC.fpnUnblock, async (email: string) => fpn.requestUnblockCode(String(email ?? '')))
  handle(IPC.fpnBrowserSignIn, async () => {
    const done = await openBrowserSignIn(getWindow())
    rebuildMenu()
    return done
  })
  handle(IPC.fpnCancelSignIn, () => {
    closeSignIn()
    fpn.cancelSignIn()
  })
  handle(IPC.fpnRemove, async (id: string) => {
    const state = await fpn.removeAccount(String(id ?? ''))
    rebuildMenu()
    return state
  })
  handle(IPC.fpnSetActive, async (id: string) => {
    const state = await fpn.setActiveAccount(String(id ?? ''))
    rebuildMenu()
    return state
  })
  handle(IPC.fpnReorder, async (ids: unknown) =>
    fpn.setAccountOrder(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [])
  )
  handle(IPC.fpnRefreshServers, async (force?: boolean) => fpn.refreshServers(force === true))
  handle(IPC.fpnLocations, () => availableLocations())
  handle(IPC.fpnPing, async () => fpn.measureLocations())

  /**
   * The backup holds live bearer tokens, so it goes to a path the user chose
   * explicitly and is written with owner-only permissions.
   */
  handle(IPC.fpnExportBackup, async () => {
    const win = getWindow()
    const chosen = await dialog.showSaveDialog(win ?? undefined!, {
      title: pickL(
        L('پشتیبان‌گیری حساب‌های فایرفاکس', 'Back up Firefox Accounts', 'Firefox hesaplarını yedekle'),
        getSettings().language
      ),
      defaultPath: join(app.getPath('documents'), `naxlo-fpn-${new Date().toISOString().slice(0, 10)}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (chosen.canceled || !chosen.filePath) return null
    const { writeFileSync, chmodSync } = await import('node:fs')
    writeFileSync(chosen.filePath, fpn.buildBackup(), 'utf8')
    try {
      chmodSync(chosen.filePath, 0o600)
    } catch {
      /* Windows has no mode bits; the file stays in the user's own folder */
    }
    log.info(SCOPE, `FPN backup written (${chosen.filePath.length} char path)`)
    return chosen.filePath
  })

  handle(IPC.fpnImportBackup, async () => {
    const win = getWindow()
    const chosen = await dialog.showOpenDialog(win ?? undefined!, {
      title: pickL(
        L('بازیابی حساب‌های فایرفاکس', 'Restore Firefox Accounts', 'Firefox hesaplarını geri yükle'),
        getSettings().language
      ),
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (chosen.canceled || chosen.filePaths.length === 0) return null
    const { readFileSync } = await import('node:fs')
    const result = fpn.importBackup(readFileSync(chosen.filePaths[0], 'utf8'))
    rebuildMenu()
    return result
  })

  /* ---------------------------------------------------------- settings */

  /**
   * Rebuild the tunnel after a setting the running core cannot pick up live
   * (routing mode, local ports). Debounced on purpose: the port fields patch
   * the settings on every keystroke, and each rebuild costs a full
   * disconnect + reconnect cycle.
   */
  let reconnectTimer: NodeJS.Timeout | null = null
  const scheduleReconnect = (reason: string, message: LString): void => {
    if (reconnectTimer) clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      if (!manager.isConnected) return
      log.info(SCOPE, `${reason} while connected — rebuilding the tunnel`)
      toast('info', L('اعمال دوبارهٔ اتصال', 'Reconnecting'), message)
      void manager
        .disconnect(reason)
        .then(() => manager.connect())
        .catch((err) => log.error(SCOPE, `reconnect after ${reason} failed`, err))
    }, 900)
  }

  handle(IPC.settingsGet, () => getSettings())
  /**
   * Write a settings patch and reconcile the running app with it.
   *
   * Both the Settings page and a profile apply go through here, so a profile
   * can never take a shortcut past the validation, the live system-proxy
   * toggle or the tunnel rebuild that the same manual change would trigger.
   */
  const applySettingsPatch = (patch: Partial<Settings>): Settings => {
    const previous = getSettings()
    const previousMode = previous.connectionMode
    const next = updateSettings(patch)
    if (patch.theme !== undefined && next.theme !== previous.theme) {
      applyThemeWindowIcon(getWindow())
      refreshTrayIcon()
    }
    setLogLevel(next.logLevel)
    applyAutoStart(next.autoStart)
    // The update policy lives in settings, so a change has to reach the
    // updater: the channel decides what a check accepts, the master switch
    // decides whether the periodic check runs at all, and un-skipping a
    // version (or moving to beta) should offer it again right away instead of
    // waiting for the next scheduled check.
    const updateTouched =
      patch.autoUpdate !== undefined ||
      patch.updateChannel !== undefined ||
      patch.updateAutoDownload !== undefined ||
      patch.updateAutoInstall !== undefined ||
      patch.updateSkippedVersion !== undefined
    if (updateTouched) {
      applyUpdaterSettings()
      syncUpdateSchedule()
      const channelMoved = next.updateChannel !== previous.updateChannel
      const skipCleared =
        previous.updateSkippedVersion !== null && next.updateSkippedVersion !== previous.updateSkippedVersion
      const switchedOn = next.autoUpdate && !previous.autoUpdate
      if (channelMoved || skipCleared || switchedOn) void runUpdateCheck('manual')
    }
    patchState({
      socksPort: next.socksPort,
      httpPort: next.httpPort,
      systemProxyEnabled: next.applySystemProxy
    })
    manager.scheduleAutoRefresh()
    // Switching proxy ↔ TUN while connected must rebuild the tunnel, or the
    // running core keeps the old (wrong) routing mode. Moving the local
    // SOCKS/HTTP ports is the same story: the core keeps listening on the
    // ports it started with, so the UI would advertise ports nothing answers.
    // Flipping the system-proxy switch while connected takes effect at once:
    // only the OS proxy setting changes, the running core stays as it is.
    if (patch.applySystemProxy !== undefined && next.applySystemProxy !== previous.applySystemProxy) {
      void manager
        .refreshSystemProxy()
        .catch((err) => log.warn(SCOPE, 'live system-proxy toggle failed', err))
    }
    const modeChanged = Boolean(patch.connectionMode) && next.connectionMode !== previousMode
    const portsChanged = next.socksPort !== previous.socksPort || next.httpPort !== previous.httpPort
    if ((modeChanged || portsChanged) && manager.isConnected) {
      scheduleReconnect(
        modeChanged ? 'mode-changed' : 'ports-changed',
        modeChanged
          ? L(
              'حالت اتصال تغییر کرد؛ تونل با تنظیمات جدید برقرار می‌شود.',
              'The connection mode changed — the tunnel is being rebuilt.'
            )
          : L(
              'پورت‌های محلی تغییر کرد؛ تونل با پورت‌های جدید برقرار می‌شود.',
              'The local ports changed — the tunnel is being rebuilt on the new ports.'
            )
      )
    }
    return next
  }

  handle(IPC.settingsSet, (patch: Partial<Settings>) => applySettingsPatch(patch))

  /* ---------------------------------------------------------- profiles */

  /** Ask the renderer to confirm a profile apply (the tray has no UI of its own). */
  const requestProfileConfirm = (request: ProfileConfirmRequest): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue
      win.webContents.send(IPC.profilesConfirm, request)
    }
  }

  /**
   * Apply a profile.
   *
   * The captured servers are reconciled against the vault first, so a profile
   * whose server was deleted still connects (with its next surviving member)
   * instead of selecting nothing. Settings go through `applySettingsPatch`, and
   * a profile that changes anything the running core cannot pick up live is
   * never applied silently while connected: the caller gets `needsConfirm`
   * back and the UI asks.
   */
  const applyProfile = async (id: string, force: boolean, source: 'ui' | 'tray'): Promise<ProfileApplyReport> => {
    const profile = findProfile(id)
    if (!profile) throw new AppError(L('پروفایل پیدا نشد', 'Profile not found', 'Profil bulunamadı'))

    const current = getSettings()
    const changes = profileChanges(current, profile)
    const rebuild = profileNeedsReconnect(current, profile)
    const connected = manager.isConnected

    if (rebuild && connected && !force) {
      if (source === 'tray') {
        showWindow()
        requestProfileConfirm({ id: profile.id, changes })
      }
      return { applied: false, needsConfirm: true, changes, settings: null }
    }

    const vault = getVault()
    const known = vault.servers.map((server) => server.id)
    const pruned = pruneServerIds(profile, known)
    if (pruned.missing > 0) {
      log.info(SCOPE, `profile ${profile.id} dropped ${pruned.missing} server(s) that no longer exist`)
    }
    if (pruned.activeServerId && pruned.activeServerId !== vault.selectedServerId) {
      updateVault({ selectedServerId: pruned.activeServerId })
      patchState({ selectedServerId: pruned.activeServerId })
    }

    const next = applySettingsPatch(profilePatch(profile))
    if (rebuild && connected) {
      // Covers routing/mux changes too, which a plain settings edit leaves for
      // the next connect: a profile is an explicit "connect like this" action.
      scheduleReconnect(
        'profile-applied',
        L(
          'پروفایل اعمال شد؛ تونل با تنظیمات آن از نو برقرار می‌شود.',
          'The profile was applied — the tunnel is being rebuilt with its settings.',
          'Profil uygulandı — tünel onun ayarlarıyla yeniden kuruluyor.'
        )
      )
    }
    markProfileApplied(profile.id)
    rebuildMenu()
    toast(
      'success',
      L('پروفایل اعمال شد', 'Profile applied', 'Profil uygulandı'),
      pickL(profile.name, next.language)
    )
    return { applied: true, needsConfirm: false, changes, settings: next }
  }

  handle(IPC.profilesList, () => getProfiles())

  handle(IPC.profilesCapture, (input: ProfileCapture) => {
    const vault = getVault()
    const profile = captureProfile({
      name: input?.name ?? { fa: '', en: '' },
      appearance: input?.appearance !== false,
      serverScope: input?.serverScope === 'pinned' || input?.serverScope === 'selected' ? input.serverScope : 'all',
      allIds: vault.servers.map((server) => server.id),
      pinned: vault.pinned,
      selectedServerId: vault.selectedServerId
    })
    if (!profile) {
      throw new AppError(
        L(
          'به سقف تعداد پروفایل‌ها رسیده‌ایم؛ یکی را پاک کن.',
          'The profile limit has been reached — remove one first.',
          'Profil sınırına ulaşıldı — önce birini silin.'
        )
      )
    }
    rebuildMenu()
    return profile
  })

  handle(IPC.profilesRename, (id: string, name: LString) => {
    const profile = renameProfile(id, name)
    if (!profile) throw new AppError(L('پروفایل پیدا نشد', 'Profile not found', 'Profil bulunamadı'))
    rebuildMenu()
    return profile
  })

  handle(IPC.profilesMove, (id: string, direction: number) => {
    const moved = moveProfile(id, direction < 0 ? -1 : 1)
    if (!moved) throw new AppError(L('جابه‌جایی ممکن نیست', 'That profile cannot move further', 'Profil daha fazla taşınamaz'))
    rebuildMenu()
    return moved
  })

  handle(IPC.profilesRemove, (id: string) => {
    const removed = removeProfile(id)
    if (removed) rebuildMenu()
    return removed
  })

  handle(IPC.profilesApply, (id: string, force?: boolean) => applyProfile(id, force === true, 'ui'))

  // The tray submenu reaches the same code path; it just has to borrow the
  // window for the confirmation.
  setProfileSelectHandler((id) => {
    void applyProfile(id, false, 'tray').catch((err) => log.warn(SCOPE, 'tray profile apply failed', err))
  })

  /* -------------------------------------------------------------- core */
  handle(IPC.coreEnsure, async () => {
    await manager.ensureCore()
    return getState().core
  })
  handle(IPC.corePick, async () => {
    const win = getWindow()
    const lang = getSettings().language
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: pickL(L('انتخاب فایل اجرایی Xray', 'Choose the Xray executable', 'Xray yürütülebilir dosyasını seç'), lang),
      buttonLabel: pickL(L('انتخاب', 'Choose', 'Seç'), lang),
      properties: ['openFile'],
      filters: [{ name: 'Xray core', extensions: process.platform === 'win32' ? ['exe'] : ['*'] }]
    })
    const path = result.filePaths[0]
    if (result.canceled || !path) return getState().core
    await manager.setCustomCore(path)
    updateSettings({ corePath: path })
    return getState().core
  })
  handle(IPC.coreCheckUpdate, async () => manager.checkCoreUpdate())

  /* -------------------------------------------------------------- logs */
  handle(IPC.logsGet, () => getLogs())
  handle(IPC.logsClear, () => {
    clearLogs()
    return true
  })

  /* ------------------------------------------------------------ window */
  handle(IPC.windowMinimize, () => {
    getWindow()?.minimize()
    return true
  })
  handle(IPC.windowMaximize, () => {
    const win = getWindow()
    if (!win) return false
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return win.isMaximized()
  })
  handle(IPC.windowClose, () => {
    const win = getWindow()
    if (!win) return true
    if (getSettings().minimizeToTray && !runtime.quitting) {
      win.hide()
      return false
    }
    win.close()
    return true
  })

  /* ------------------------------------------------------------- shell */
  handle(IPC.shellOpen, async (url: string) => {
    if (!isAllowedExternalUrl(url)) {
      log.warn(SCOPE, 'blocked external link request')
      throw new AppError(L('باز کردن این آدرس مجاز نیست', 'Opening this address is not allowed'))
    }
    await shell.openExternal(url)
    return true
  })

  handle(IPC.clipboardWrite, async (payload: { kind: 'link' | 'text'; serverId?: string }) => {
    if (payload.kind === 'link') {
      const server = getVault().servers.find((s) => s.id === payload.serverId)
      if (!server?.raw) throw new AppError(L('لینک این کانفیگ در دسترس نیست', 'The link for this config is unavailable'))
      clipboard.writeText(server.raw)
      log.info(SCOPE, 'a config link was copied to the clipboard (contents not logged)')
      return true
    }
    clipboard.writeText(redact(payload.serverId ?? ''))
    return true
  })

  /* ------------------------------------------------------- log streaming */
  onLog((entry: LogEntry) => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(IPC.logsChanged, entry)
  })
}

/** Refresh a single stored subscription and keep state + vault in sync. */
async function refreshOne(id: string): Promise<FetchReport> {
  const entry = getVault().subscriptions.find((sub) => sub.id === id)
  if (!entry) throw new AppError(L('اشتراک پیدا نشد', 'Subscription not found'))
  setSubscriptionFetching(id, true)
  try {
    const report = entry.filePath
      ? await refreshFileSubscription(entry.filePath, entry.password ?? null)
      : await refreshSubscription(entry.url)
    if (report.needPassword) {
      const message = L(
        'این فایل رمز دارد؛ رمز را از «وارد کردن از فایل» وارد کنید تا ذخیره شود',
        'This file is password-protected; enter its password via "Import from file" so it can be stored'
      )
      updateVault({
        subscriptions: getVault().subscriptions.map((sub) => (sub.id === id ? { ...sub, lastError: message } : sub))
      })
      syncSubscriptions()
      throw new AppError(message)
    }
    syncSubscriptions()
    rebuildMenu()
    return report
  } catch (err) {
    const message = toLString(err)
    updateVault({
      subscriptions: getVault().subscriptions.map((sub) =>
        sub.id === id ? { ...sub, lastError: message } : sub
      )
    })
    syncSubscriptions()
    throw err
  } finally {
    setSubscriptionFetching(id, false)
  }
}

function listServers(reveal: boolean): ServerView[] {
  const pinned = new Set(getVault().pinned)
  return getVault().servers.map((s) => toServerView(s, reveal, pinned.has(s.id)))
}

/** Immediate emergency stop: disconnect, force the system proxy off, toast. */
export async function panicNow(): Promise<boolean> {
  log.warn(SCOPE, 'PANIC triggered — emergency disconnect')
  try {
    if (manager.isConnected) await manager.disconnect('panic')
  } catch (err) {
    log.error(SCOPE, 'panic disconnect failed', err)
  }
  try {
    await restoreSystemProxy()
  } catch (err) {
    log.error(SCOPE, 'panic could not restore system proxy', err)
  }
  patchState({ systemProxyApplied: false })
  toast('warning', L('قطع اضطراری انجام شد', 'Panic disconnect completed'))
  return true
}

export function syncSubscriptionCounts(): void {
  syncSubscriptions()
}

function applyAutoStart(enabled: boolean): void {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: enabled ? ['--autostart'] : []
    })
  } catch (err) {
    log.warn(SCOPE, 'could not change auto-start', err)
  }
}

export function bootstrapSettings(): Settings {
  const settings = loadSettings()
  setLogLevel(settings.logLevel)
  patchState({
    socksPort: settings.socksPort,
    httpPort: settings.httpPort,
    systemProxyEnabled: settings.applySystemProxy
  })
  return settings
}

export function persistAll(): void {
  persistNow()
}

export { purgeDownloadedCores }
