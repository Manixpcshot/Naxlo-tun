/**
 * Connection manager.
 *
 * Owns the whole lifecycle: core resolution → config generation → process
 * supervision → local-port readiness → optional system proxy → verification
 * through the proxy. Everything is reported as `AppState` so the renderer can
 * animate the transitions.
 */
import { dirname, join } from 'node:path'
import net from 'node:net'
import { app } from 'electron'
import { log } from '../logger'
import { redact, registerSecret } from '../redact'
import { getSettings } from '../settings'
import { getVault, updateVault } from '../secretStore'
import { downloadCore, findCore, latestReleaseTag, readVersion, type CoreLocation } from './core'
import { buildXrayConfig, validateConfig } from './config'
import { ensureGeoAssets, geoAssetLocation, needsGeoAssets } from './geo'
import { ensureWintun } from './wintun'
import { isAdmin } from '../elevate'
import { cleanupStaleConfigs, startCore, type RunHandle } from './runner'
import { fetchIdentityThroughProxy, requestThroughProxy, tcpPing, waitForPort } from '../net'
import { applySystemProxy, readSystemProxy, restoreSystemProxy } from '../systemProxy'
import { getState, patchCore, patchState, setConnection, toast } from '../../state'
import * as stats from '../stats'
import { maskAddress, PINNED_XRAY_VERSION, type ServerConfig } from '../../../shared/bridge'
import { AppError, composeL, L, toLString } from '../../../shared/i18n'
import { portsCollide } from '../../../shared/settings'

const SCOPE = 'xray'

class XrayManager {
  private handle: RunHandle | null = null
  private stopping = false
  private busy = false
  /**
   * Bumped on every disconnect/teardown so a connect() that is still awaiting
   * slow steps (core download, port wait, probe) can notice it was cancelled
   * and never resurrect a tunnel the user already asked to stop.
   */
  private generation = 0
  /** Which connect() generation currently owns the `busy` flag. */
  private busyOwner: number | null = null
  private activeServerId: string | null = null
  private core: CoreLocation | null = null
  private refreshTimer: NodeJS.Timeout | null = null
  private latencyTimer: NodeJS.Timeout | null = null
  private probeFailures = 0
  /** Called after repeated probe failures so the app can switch servers. */
  failoverHandler: ((failedServerId: string) => void) | null = null
  /** Injected by the bootstrap layer to avoid an import cycle. */
  autoRefreshHandler: (() => Promise<void>) | null = null

  async init(): Promise<void> {
    cleanupStaleConfigs()
    await this.refreshCoreStatus()
    const settings = getSettings()
    const proxyState = await readSystemProxy()
    const ours = `${settings.listenAddress}:${settings.httpPort}`
    if (proxyState.applied && proxyState.server === ours) {
      log.warn(SCOPE, 'leftover system proxy from a previous session found — restoring')
      try {
        await restoreSystemProxy()
        patchState({ systemProxyApplied: false })
      } catch (err) {
        log.error(SCOPE, 'could not restore leftover proxy', err)
      }
    }
    this.scheduleAutoRefresh()
  }

  /* ---------------------------------------------------------------- core */

  async refreshCoreStatus(): Promise<CoreLocation | null> {
    const settings = getSettings()
    const found = await findCore(settings.corePath)
    this.core = found
    patchCore({
      ready: Boolean(found),
      path: found ? found.path : null,
      version: found ? (found.version ?? PINNED_XRAY_VERSION) : null,
      source: found ? found.source : null,
      error: null
    })
    if (!found && getState().connection !== 'connected') setConnection('core-missing')
    if (found && getState().connection === 'core-missing') setConnection('idle')
    return found
  }

  async ensureCore(): Promise<CoreLocation> {
    const existing = await this.refreshCoreStatus()
    if (existing) return existing

    patchCore({ downloading: true, progress: 0, error: null })
    toast(
      'info',
      L('در حال دریافت هستهٔ Xray', 'Downloading the Xray core'),
      L('برای نخستین اجرا هستهٔ رسمی Xray دانلود و اعتبارسنجی می‌شود.', 'On first run the official Xray core is downloaded and verified.')
    )
    try {
      const path = await downloadCore((progress) => {
        const total = progress.total ?? 0
        patchCore({ progress: total ? Math.min(1, progress.received / total) : null })
      })
      const version = await readVersion(path)
      this.core = { path, version, source: 'downloaded' }
      patchCore({
        ready: true,
        downloading: false,
        progress: null,
        path,
        version,
        source: 'downloaded',
        error: null
      })
      if (getState().connection === 'core-missing') setConnection('idle')
      toast(
        'success',
        L('هستهٔ Xray آماده است', 'Xray core is ready'),
        L(`نسخهٔ ${version ?? PINNED_XRAY_VERSION}`, `Version ${version ?? PINNED_XRAY_VERSION}`, `Sürüm ${version ?? PINNED_XRAY_VERSION}`)
      )
      return this.core
    } catch (err) {
      const localized = toLString(err)
      localized.fa = redact(localized.fa)
      localized.en = redact(localized.en)
      patchCore({ downloading: false, progress: null, ready: false, error: localized })
      toast('error', L('دریافت هسته ناموفق بود', 'Core download failed'), localized)
      throw err instanceof Error ? err : new AppError(localized)
    }
  }

  async checkCoreUpdate(): Promise<{ current: string | null; latest: string | null; updateAvailable: boolean }> {
    const current = this.core?.version ?? null
    const latestTag = await latestReleaseTag()
    const latest = latestTag ? latestTag.replace(/^v/, '') : null
    return { current, latest, updateAvailable: Boolean(latest && current && latest !== current) }
  }

  async setCustomCore(path: string): Promise<CoreLocation> {
    const version = await readVersion(path)
    if (!version) {
      throw new AppError(L('فایل انتخاب‌شده یک هستهٔ Xray معتبر نیست', 'The selected file is not a valid Xray core'))
    }
    this.core = { path, version, source: 'custom' }
    patchCore({ ready: true, path, version, source: 'custom', error: null })
    if (getState().connection === 'core-missing') setConnection('idle')
    log.info(SCOPE, 'custom core registered')
    return this.core
  }

  /* ------------------------------------------------------------ connect */

  async connect(serverId?: string): Promise<void> {
    if (this.busy) {
      toast('warning', L('عملیات در جریان است', 'Operation in progress'), L('لطفاً تا پایان کار فعلی صبر کنید.', 'Please wait for the current task to finish.'))
      return
    }
    const vault = getVault()
    const id = serverId ?? vault.selectedServerId
    const server = vault.servers.find((s) => s.id === id)
    if (!server) {
      setConnection('error', L('سروری برای اتصال انتخاب نشده است', 'No server is selected'))
      toast(
        'error',
        L('سروری انتخاب نشده', 'No server selected'),
        L('ابتدا یک کانفیگ را از فهرست سرورها انتخاب کنید.', 'Pick a config from the server list first.')
      )
      return
    }
    const invalid = validateConfig(server)
    if (invalid) {
      setConnection('error', invalid)
      toast('error', L('کانفیگ نامعتبر', 'Invalid configuration', 'Geçersiz yapılandırma'), invalid)
      return
    }

    this.busy = true
    this.stopping = false
    const gen = ++this.generation
    this.busyOwner = gen
    const stale = (): boolean => gen !== this.generation
    try {
      registerSecret(server.credential, 'credential')
      registerSecret(server.pbk, 'pbk')
      registerSecret(server.address, 'address')

      updateVault({ selectedServerId: server.id })
      this.activeServerId = server.id
      patchState({
        selectedServerId: server.id,
        activeServerId: server.id,
        activeSubscriptionId: server.subscriptionId,
        activeServerName: server.name,
        activeServerAddressMasked: maskAddress(server.address),
        lastError: null,
        identity: null,
        latencyMs: null,
        startedAt: null
      })
      setConnection('preparing')

      const core = await this.ensureCore()
      if (stale()) {
        log.info(SCOPE, 'connect cancelled while resolving the core')
        return
      }
      const settings = getSettings()

      // Both inbounds on one port makes Xray exit with an opaque bind error;
      // say what is actually wrong before spawning anything.
      if (portsCollide(settings)) {
        throw new AppError(
          L(
            `پورت SOCKS و HTTP هر دو ${settings.socksPort} هستند؛ یکی را تغییر دهید`,
            `The SOCKS and HTTP ports are both ${settings.socksPort} — change one of them`,
            `SOCKS ve HTTP portlarının ikisi de ${settings.socksPort} — birini değiştirin`
          )
        )
      }

      // Routing rules (iran-direct / block-ads) are resolved by Xray at startup
      // from geoip.dat/geosite.dat — fetch them before the core is spawned or
      // it would exit immediately with an opaque error.
      if (needsGeoAssets(settings)) {
        await ensureGeoAssets(geoAssetsDir(), 120_000, (file, phase) =>
          log.info(SCOPE, phase === 'download' ? `downloading routing data ${file}` : `routing data ${file} ready`)
        )
        if (stale()) {
          log.info(SCOPE, 'connect cancelled while fetching routing data')
          return
        }
      }

      if (await portInUse(settings.listenAddress, settings.socksPort)) {
        throw new AppError(
          L(
            `پورت ${settings.socksPort} توسط برنامهٔ دیگری اشغال شده است`,
            `Port ${settings.socksPort} is already used by another application`,
            `${settings.socksPort} portu başka bir uygulama tarafından kullanılıyor`
          )
        )
      }
      if (await portInUse(settings.listenAddress, settings.httpPort)) {
        throw new AppError(
          L(
            `پورت ${settings.httpPort} توسط برنامهٔ دیگری اشغال شده است`,
            `Port ${settings.httpPort} is already used by another application`,
            `${settings.httpPort} portu başka bir uygulama tarafından kullanılıyor`
          )
        )
      }

      if (settings.connectionMode === 'tun') {
        if (!isAdmin()) {
          throw new AppError(
            L(
              'حالت TUN به دسترسی مدیر نیاز دارد؛ از صفحهٔ تنظیمات اجازهٔ باز شدن مجدد برنامه به‌عنوان مدیر را بدهید',
              'TUN mode needs administrator rights — allow the elevated relaunch from the Settings page'
            )
          )
        }
        await ensureWintun(dirname(core.path))
      }
      if (stale()) {
        log.info(SCOPE, 'connect cancelled during TUN preparation')
        return
      }

      setConnection('starting')
      const geoDir = geoAssetLocation(core.path, geoAssetsDir())
      const config = buildXrayConfig({ server, settings, geoDir })
      const handle = startCore({
        corePath: core.path,
        config,
        geoDir,
        onOutput: (line) => {
          if (/failed|error|panic/i.test(line)) log.warn('xray:out', line)
        }
      })
      this.handle = handle

      void handle.exited.then(async ({ code, signal }) => {
        if (this.stopping || this.handle !== handle) return
        this.handle = null
        log.error(SCOPE, `core exited unexpectedly (code=${code}, signal=${signal})`)
        await this.cleanupAfterFailure(
          L(
            `هستهٔ Xray به شکل غیرمنتظره بسته شد (کد ${code ?? signal ?? 'نامشخص'})`,
            `The Xray core exited unexpectedly (code ${code ?? signal ?? 'unknown'})`,
            `Xray çekirdeği beklenmedik şekilde kapandı (kod ${code ?? signal ?? 'bilinmiyor'})`
          )
        )
      })

      const ready = await waitForPort(settings.listenAddress, settings.httpPort, 9000)
      if (!ready) {
        throw new AppError(
          L('ایجاد پروکسی محلی ناموفق بود؛ پورت داخلی پاسخ نمی‌دهد', 'Local proxy failed to start — the inbound port is not responding')
        )
      }
      if (stale()) {
        log.info(SCOPE, 'connect cancelled while waiting for the inbound port')
        await this.restoreProxyIfOurs()
        return
      }

      if (settings.applySystemProxy && settings.connectionMode !== 'tun') {
        try {
          await applySystemProxy(settings.listenAddress, settings.httpPort)
          if (!stale()) patchState({ systemProxyApplied: true })
        } catch (err) {
          log.warn(SCOPE, 'system proxy could not be applied — staying in manual mode', err)
          toast(
            'warning',
            L('پروکسی سیستم تنظیم نشد', 'System proxy could not be applied'),
            L('پروکسی محلی فعال است؛ می‌توانید دستی روی پورت HTTP تنظیم کنید.', 'The local proxy is running — you can point apps at the HTTP port manually.')
          )
        }
      }

      const probe = await requestThroughProxy(settings.listenAddress, settings.httpPort, settings.testUrl, 15000)
      if (stale()) {
        log.info(SCOPE, 'connect cancelled during the connection test')
        await this.restoreProxyIfOurs()
        return
      }
      if (!probe.ok) {
        throw new AppError(
          probe.error
            ? composeL(probe.error, {
                fa: (detail) => `تست اتصال ناموفق: ${detail}`,
                en: (detail) => `Connection test failed: ${detail}`,
                tr: (detail) => `Bağlantı testi başarısız: ${detail}`
              })
            : L(
                `تست اتصال ناموفق (کد ${probe.status})`,
                `Connection test failed (status ${probe.status})`,
                `Bağlantı testi başarısız (durum ${probe.status})`
              )
        )
      }

      patchState({ startedAt: Date.now(), latencyMs: probe.ms })
      setConnection('connected')
      updateVault({ lastConnectedAt: Date.now() })
      stats.beginSession(server.id, server.name, settings.connectionMode)
      this.startLatencyProbe()
      log.info(SCOPE, `connected to ${server.name} in ${probe.ms}ms`)
      toast('success', L('اتصال برقرار شد', 'Connected'), L(`${server.name} • ${probe.ms}ms`, `${server.name} • ${probe.ms}ms`, `${server.name} • ${probe.ms}ms`))

      void this.refreshIdentity()
    } catch (err) {
      if (stale()) {
        log.info(SCOPE, 'connect aborted after a newer disconnect — skipping failure UI')
        return
      }
      const message = err instanceof Error ? redact(err.message) : redact(err)
      log.error(SCOPE, 'connect failed', message)
      await this.cleanupAfterFailure(message)
      toast('error', L('اتصال برقرار نشد', 'Connection failed', 'Bağlantı kurulamadı'), message)
    } finally {
      if (this.busyOwner === gen) {
        this.busyOwner = null
        this.busy = false
      }
    }
  }

  async disconnect(reason = 'user'): Promise<void> {
    this.stopping = true
    this.generation += 1
    this.busyOwner = null
    this.busy = false
    this.stopLatencyProbe()
    const handle = this.handle
    this.handle = null
    if (handle) setConnection('stopping')

    if (handle) {
      try {
        await handle.stop(reason)
      } catch (err) {
        log.error(SCOPE, 'could not stop core cleanly', err)
      }
    }

    try {
      const proxy = await readSystemProxy()
      const settings = getSettings()
      if (proxy.applied && proxy.server === `${settings.listenAddress}:${settings.httpPort}`) {
        await restoreSystemProxy()
      }
    } catch (err) {
      log.error(SCOPE, 'could not restore system proxy', err)
    }

    patchState({
      systemProxyApplied: false,
      startedAt: null,
      latencyMs: null,
      identity: null,
      activeServerId: null,
      activeSubscriptionId: null,
      activeServerName: null,
      activeServerAddressMasked: null,
      lastError: null
    })
    this.activeServerId = null
    this.stopping = false
    stats.endSession(reason)
    setConnection('idle')
    log.info(SCOPE, `disconnected (${reason})`)
    if (reason === 'user') toast('info', L('اتصال قطع شد', 'Disconnected'))
  }

  /**
   * A cancelled connect may finish applying the system proxy *after* a
   * disconnect already restored the user's settings — put them back again.
   */
  private async restoreProxyIfOurs(): Promise<void> {
    try {
      const proxy = await readSystemProxy()
      const settings = getSettings()
      if (proxy.applied && proxy.server === `${settings.listenAddress}:${settings.httpPort}`) {
        await restoreSystemProxy()
        patchState({ systemProxyApplied: false })
      }
    } catch (err) {
      log.warn(SCOPE, 'stale-connect proxy rollback failed', err)
    }
  }

  /**
   * The "apply system proxy" switch was flipped while the tunnel is up: apply
   * or release the Windows proxy right away instead of waiting for the next
   * connect. The running core itself does not change.
   */
  async refreshSystemProxy(): Promise<void> {
    if (!this.isConnected) return
    const settings = getSettings()
    if (settings.applySystemProxy && settings.connectionMode !== 'tun') {
      try {
        await applySystemProxy(settings.listenAddress, settings.httpPort)
        patchState({ systemProxyApplied: true })
        log.info(SCOPE, 'system proxy applied after the live toggle')
      } catch (err) {
        log.warn(SCOPE, 'system proxy could not be applied — staying in manual mode', err)
        toast(
          'warning',
          L('پروکسی سیستم تنظیم نشد', 'System proxy could not be applied'),
          L(
            'پروکسی محلی فعال است؛ می‌توانید دستی روی پورت HTTP تنظیم کنید.',
            'The local proxy is running — you can point apps at the HTTP port manually.'
          )
        )
      }
    } else {
      await this.restoreProxyIfOurs()
      log.info(SCOPE, 'system proxy released after the live toggle')
    }
  }

  /** Emergency teardown used on app quit. */
  async shutdown(): Promise<void> {
    this.stopping = true
    this.generation += 1
    this.busyOwner = null
    this.stopLatencyProbe()
    try {
      if (this.handle) {
        await this.handle.stop('shutdown')
        this.handle = null
      }
      const proxy = await readSystemProxy()
      const settings = getSettings()
      if (proxy.applied && proxy.server === `${settings.listenAddress}:${settings.httpPort}`) {
        await restoreSystemProxy()
      }
    } catch (err) {
      log.error(SCOPE, 'shutdown cleanup failed', err)
    }
  }

  private async cleanupAfterFailure(message: string | import('../../../shared/i18n').LString): Promise<void> {
    this.stopping = true
    this.stopLatencyProbe()
    const handle = this.handle
    this.handle = null
    if (handle) {
      try {
        await handle.stop('failure')
      } catch {
        /* ignore */
      }
    }
    try {
      const proxy = await readSystemProxy()
      const settings = getSettings()
      if (proxy.applied && proxy.server === `${settings.listenAddress}:${settings.httpPort}`) {
        await restoreSystemProxy()
      }
    } catch {
      /* ignore */
    }
    patchState({
      systemProxyApplied: false,
      startedAt: null,
      latencyMs: null,
      identity: null,
      activeServerId: null,
      activeSubscriptionId: null,
      activeServerName: null,
      activeServerAddressMasked: null
    })
    this.activeServerId = null
    this.probeFailures = 0
    this.stopping = false
    stats.endSession('failure')
    setConnection('error', message)
  }

  /** Re-measure latency through the proxy so the UI sparkline stays alive. */
  private startLatencyProbe(): void {
    this.stopLatencyProbe()
    this.latencyTimer = setInterval(() => {
      if (!this.handle) {
        this.stopLatencyProbe()
        return
      }
      stats.touchActiveSession()
      const settings = getSettings()
      void requestThroughProxy(settings.listenAddress, settings.httpPort, settings.testUrl, 8000).then((probe) => {
        if (!this.handle) return
        if (probe.ok) {
          this.probeFailures = 0
          patchState({ latencyMs: probe.ms })
          return
        }
        this.probeFailures += 1
        log.warn(SCOPE, `latency probe failed (${this.probeFailures} in a row)`)
        if (this.probeFailures >= 3 && this.failoverHandler && this.activeServerId) {
          this.probeFailures = 0
          this.failoverHandler(this.activeServerId)
        }
      })
    }, 25_000)
  }

  private stopLatencyProbe(): void {
    if (this.latencyTimer) {
      clearInterval(this.latencyTimer)
      this.latencyTimer = null
    }
  }

  async refreshIdentity(): Promise<void> {
    const settings = getSettings()
    if (!this.handle) return
    const identity = await fetchIdentityThroughProxy(settings.listenAddress, settings.httpPort, 10000)
    if (identity && this.handle) {
      patchState({ identity })
      log.info(SCOPE, 'public identity refreshed')
    }
  }

  /* ---------------------------------------------------------- latencies */

  async testServer(serverId: string): Promise<number | null> {
    const server = getVault().servers.find((s) => s.id === serverId)
    if (!server || !server.address || !server.port) return null
    const latency = await tcpPing(server.address, server.port, 5000)
    this.storeLatency(serverId, latency)
    return latency
  }

  async testAll(limit = 400): Promise<number> {
    const servers = getVault().servers.filter((s) => s.supported).slice(0, limit)
    log.info(SCOPE, `testing latency for ${servers.length} servers`)
    const concurrency = 12
    let index = 0
    const worker = async (): Promise<void> => {
      while (index < servers.length) {
        const current = servers[index++]
        const latency = await tcpPing(current.address, current.port, 4000)
        this.storeLatency(current.id, latency)
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, servers.length)) }, worker))
    toast(
      'success',
      L('تست تأخیر انجام شد', 'Latency test finished'),
      L(`${servers.length} سرور بررسی شد`, `${servers.length} servers tested`, `${servers.length} sunucu test edildi`)
    )
    return servers.length
  }

  private storeLatency(serverId: string, latency: number | null): void {
    const vault = getVault()
    const servers = vault.servers.map((s) =>
      s.id === serverId ? { ...s, latencyMs: latency, latencyAt: Date.now() } : s
    )
    updateVault({ servers })
  }

  /* ------------------------------------------------- subscription timer */

  scheduleAutoRefresh(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer)
      this.refreshTimer = null
    }
    const minutes = getSettings().autoRefreshMinutes
    if (!minutes || minutes <= 0) return
    this.refreshTimer = setInterval(() => {
      // The multi-subscription vault (1.2.0+) keeps sources in `subscriptions`;
      // the legacy single-URL field is null for every modern vault.
      if (getVault().subscriptions.length === 0) return
      log.info(SCOPE, 'auto-refreshing subscription')
      void this.autoRefreshHandler?.()
    }, minutes * 60_000)
  }

  get isConnected(): boolean {
    return this.handle !== null
  }

  getActiveServer(): ServerConfig | null {
    if (!this.activeServerId) return null
    return getVault().servers.find((s) => s.id === this.activeServerId) ?? null
  }
}

function portInUse(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket()
    socket.setTimeout(500)
    const done = (result: boolean): void => {
      socket.destroy()
      resolve(result)
    }
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
    socket.connect(port, host)
  })
}

/** Writable home for geoip.dat / geosite.dat (XRAY_LOCATION_ASSET). */
export function geoAssetsDir(): string {
  return join(app.getPath('userData'), 'xray', 'assets')
}

export const manager = new XrayManager()
