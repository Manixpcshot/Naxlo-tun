/**
 * Automatic application updates (GitHub provider, electron-updater).
 *
 * Two halves, one decision each:
 *
 *   • **whether** to update — `src/main/lib/update.ts` reads the GitHub feed
 *     and applies the user's policy (channel, skipped version, what is newer
 *     than the running build, which asset belongs to this OS).
 *   • **how** to update — electron-updater downloads the package, verifies the
 *     sha512 published in `latest.yml`, uses the release's blockmap to fetch
 *     only the changed blocks when one is published, and runs the installer on
 *     a single restart.
 *
 * So `autoDownload` stays **off**: a check decides, and only then is a download
 * started. That is what makes "skip this version", "beta channel" and "download
 * but do not install yet" mean anything at all. The browser is never opened
 * (web installer disabled) — the only path is download → verify → install.
 *
 * Checks happen on launch, every `UPDATE_CHECK_INTERVAL_MS` while the app runs,
 * and whenever the user asks. In development (`app.isPackaged === false`) the
 * check still works so the UI can be exercised, but downloading and installing
 * are no-ops that keep hot reload alive.
 */
import { app } from 'electron'
import { autoUpdater, type ProgressInfo, type UpdateInfo } from 'electron-updater'
import { log } from './logger'
import { L } from '../../shared/i18n'
import { getSettings } from './settings'
import { patchUpdate, toast } from '../state'
import { checkAppUpdate, offeredRelease } from './update'
import { UPDATE_CHECK_INTERVAL_MS, type ReleaseSummary } from '../../shared/update'
import type { AppUpdateInfo } from '../../shared/api'

const SCOPE = 'updater'

let initialised = false
let installTimer: NodeJS.Timeout | null = null
let checkTimer: NodeJS.Timeout | null = null
let retryScheduled = false
/** Consecutive background retries after updater errors (bounded on purpose). */
let retryCount = 0
const MAX_RETRIES = 3
let lastInfo: AppUpdateInfo | null = null

/** What the most recent check decided (null before the first one). */
export function lastUpdateInfo(): AppUpdateInfo | null {
  return lastInfo
}

export function initAutoUpdater(): void {
  if (initialised) return
  initialised = true

  try {
    // The check decides, the updater executes: never let it download on its own.
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowDowngrade = false
    autoUpdater.disableWebInstaller = true
    // Installers are published unsigned; integrity comes from the sha512
    // checksums inside latest.yml, which electron-updater always verifies.
    autoUpdater.on('checking-for-update', () => {
      log.info(SCOPE, 'electron-updater is reading the feed…')
      patchUpdate({ checking: true, error: null })
    })

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      retryCount = 0
      // With autoDownload off this only means "resolved"; the download is
      // started by `downloadUpdate`, which owns the `downloading` flag.
      log.info(SCOPE, `electron-updater resolved ${info.version}`)
      patchUpdate({ availableVersion: info.version, error: null })
    })

    autoUpdater.on('update-not-available', () => {
      log.info(SCOPE, 'electron-updater found nothing newer')
      retryCount = 0
      patchUpdate({ checking: false, downloading: false, progress: null })
    })

    autoUpdater.on('download-progress', (progress: ProgressInfo) => {
      patchUpdate({
        downloading: true,
        progress: Number.isFinite(progress.percent) ? progress.percent / 100 : null,
        totalBytes: Number.isFinite(progress.total) ? progress.total : null,
        transferredBytes: Number.isFinite(progress.transferred) ? progress.transferred : null,
        bytesPerSecond: Number.isFinite(progress.bytesPerSecond) ? progress.bytesPerSecond : null
      })
    })

    autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
      log.info(SCOPE, `update downloaded: ${info.version}`)
      retryCount = 0
      patchUpdate({
        checking: false,
        downloading: false,
        progress: null,
        bytesPerSecond: null,
        downloadedVersion: info.version,
        ready: true
      })
      toast(
        'success',
        L('به‌روزرسانی آمادهٔ نصب است', 'Update ready to install', 'Güncelleme kurulmaya hazır'),
        L(
          `نسخهٔ ${info.version} دانلود و تأیید شد؛ هر زمان بخواهید نصب می‌شود.`,
          `Version ${info.version} was downloaded and verified — install it whenever you like.`,
          `${info.version} sürümü indirildi ve doğrulandı — istediğiniz zaman kurun.`
        )
      )
      const settings = getSettings()
      if (settings.autoUpdate && settings.updateAutoInstall) scheduleInstall(6000)
    })

    autoUpdater.on('error', (error: Error) => {
      log.warn(SCOPE, 'updater error', error?.message ?? '')
      patchUpdate({
        checking: false,
        downloading: false,
        progress: null,
        bytesPerSecond: null,
        error: L(
          'بررسی به‌روزرسانی ناموفق بود',
          'The update check failed',
          'Güncelleme denetimi başarısız oldu'
        )
      })
      // Transient network hiccups are common; retry after a short delay so
      // self-update needs no user action — but bound the loop so a broken
      // feed cannot keep the network busy forever.
      if (!retryScheduled && retryCount < MAX_RETRIES) {
        retryScheduled = true
        retryCount += 1
        setTimeout(() => {
          retryScheduled = false
          void runUpdateCheck('retry')
        }, 45_000)
      }
    })

    applyUpdaterSettings()
    log.info(SCOPE, app.isPackaged ? 'auto-updater ready' : 'auto-updater idle (development build)')
  } catch (err) {
    log.error(SCOPE, 'could not initialise auto-updater', err)
  }
}

/**
 * Point electron-updater at the release the policy picked.
 *
 * `channel` selects the manifest that gets read (`latest.yml` or `beta.yml`),
 * so it follows the release actually being offered rather than the setting
 * alone: a beta-channel user with no beta published still resolves the stable
 * manifest instead of failing on a file that does not exist. `autoDownload`
 * stays off no matter what the settings say — starting a download is ours.
 */
export function applyUpdaterSettings(offered?: ReleaseSummary | null): void {
  if (!app.isPackaged) return
  try {
    const settings = getSettings()
    const prerelease = offered ? offered.prerelease : false
    autoUpdater.channel = prerelease ? 'beta' : 'latest'
    autoUpdater.allowPrerelease = prerelease || settings.updateChannel === 'beta'
    autoUpdater.autoInstallOnAppQuit = settings.updateAutoInstall
    autoUpdater.autoDownload = false
  } catch (err) {
    log.warn(SCOPE, 'could not apply update settings', err)
  }
}

/** (Re)start the background check timer according to the master switch. */
export function syncUpdateSchedule(): void {
  if (!app.isPackaged) return
  if (checkTimer) {
    clearInterval(checkTimer)
    checkTimer = null
  }
  if (!getSettings().autoUpdate) return
  checkTimer = setInterval(() => void runUpdateCheck('interval'), UPDATE_CHECK_INTERVAL_MS)
  log.info(SCOPE, `checking for updates every ${Math.round(UPDATE_CHECK_INTERVAL_MS / 3600000)}h`)
}

export type UpdateCheckSource = 'launch' | 'manual' | 'interval' | 'retry'

/**
 * Ask GitHub, apply the policy, publish the answer in app state, and start the
 * download when the user asked for that to happen by itself.
 */
export async function runUpdateCheck(source: UpdateCheckSource = 'manual'): Promise<AppUpdateInfo> {
  patchUpdate({ checking: true, error: null })
  const info = await checkAppUpdate()
  lastInfo = info
  retryCount = info.updateAvailable || info.latest ? 0 : retryCount
  patchUpdate({
    checking: false,
    lastCheckedAt: info.checkedAt,
    availableVersion: info.updateAvailable ? info.latest : null,
    releaseUrl: info.releaseUrl,
    notes: info.notes,
    sizeBytes: info.sizeBytes,
    publishedAt: info.publishedAt,
    prerelease: info.prerelease,
    ...(info.updateAvailable ? {} : { downloading: false, progress: null, bytesPerSecond: null })
  })

  if (info.updateAvailable && info.latest) {
    if (source !== 'manual') {
      // A manual check is answered by the button that asked; a background one
      // has to announce itself or the user never learns there is something new.
      toast(
        'info',
        L('نسخهٔ جدید پیدا شد', 'Update found', 'Yeni sürüm bulundu'),
        L(
          `نسخهٔ ${info.latest}${info.prerelease ? ' (آزمایشی)' : ''} ${
            getSettings().updateAutoDownload ? 'در حال دانلود است…' : 'آمادهٔ دانلود است.'
          }`,
          `Version ${info.latest}${info.prerelease ? ' (pre-release)' : ''} ${
            getSettings().updateAutoDownload ? 'is downloading…' : 'is ready to download.'
          }`,
          `${info.latest} sürümü${info.prerelease ? ' (ön sürüm)' : ''} ${
            getSettings().updateAutoDownload ? 'indiriliyor…' : 'indirmeye hazır.'
          }`
        )
      )
    }
    if (getSettings().updateAutoDownload) void downloadUpdate()
  }
  return info
}

/** Ask GitHub for a newer release; safe to call repeatedly. */
export async function checkForUpdates(): Promise<void> {
  await runUpdateCheck('manual')
}

/**
 * Fetch the offered update now (the «download» button, or the auto setting).
 *
 * electron-updater refuses to download before its own check has resolved the
 * provider and the file list («Please check update first»), so a check always
 * comes first here too: ours decided *whether* to offer, this one resolves
 * *what* to fetch. With `autoDownload` off that check never downloads anything
 * by itself.
 */
export async function downloadUpdate(): Promise<boolean> {
  if (!app.isPackaged) {
    log.info(SCOPE, 'download skipped in a development build')
    return false
  }
  applyUpdaterSettings(offeredRelease())
  patchUpdate({ downloading: true, error: null })
  try {
    const resolved = await autoUpdater.checkForUpdates()
    if (!resolved?.isUpdateAvailable) {
      log.info(SCOPE, 'nothing to download — the manifest has no newer build')
      patchUpdate({ downloading: false, progress: null, bytesPerSecond: null })
      return false
    }
    await autoUpdater.downloadUpdate()
    return true
  } catch (err) {
    log.warn(SCOPE, 'download failed', err instanceof Error ? err.message : err)
    patchUpdate({
      downloading: false,
      progress: null,
      bytesPerSecond: null,
      error: L('دانلود به‌روزرسانی ناموفق بود', 'The update download failed', 'Güncelleme indirilemedi')
    })
    return false
  }
}

/** Called once, a few seconds after launch. */
export function checkForUpdatesOnLaunch(): void {
  syncUpdateSchedule()
  if (!getSettings().autoUpdate) return
  setTimeout(() => void runUpdateCheck('launch'), 6000)
}

export function scheduleInstall(delayMs = 0): void {
  if (!app.isPackaged) return
  if (installTimer) clearTimeout(installTimer)
  installTimer = setTimeout(() => {
    installNow()
  }, delayMs)
}

/** Quit and run the downloaded installer; it relaunches the app. */
export function installNow(): void {
  if (!app.isPackaged) {
    log.info(SCOPE, 'install skipped in a development build')
    return
  }
  log.info(SCOPE, 'quitting to install update')
  try {
    autoUpdater.quitAndInstall(true, true)
  } catch (err) {
    log.error(SCOPE, 'quitAndInstall failed', err)
    patchUpdate({
      error: L('نصب به‌روزرسانی ناموفق بود', 'Update installation failed', 'Güncelleme kurulamadı')
    })
  }
}
