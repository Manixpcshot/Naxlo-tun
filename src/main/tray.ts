/**
 * Tray icon + quick menu.
 *
 * The tray gives Naxlo the behaviour users expect from a proxy client: closing
 * the window keeps the session alive, and the current state is always one click
 * away. Tooltips never contain server details.
 */
import { Menu, Tray, app, nativeImage, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { themeTrayIconPath } from './lib/themeChrome'
import { getProfiles } from './lib/profiles'
import { pickL, type Lang } from '../shared/i18n'
import { join } from 'node:path'
import { getState } from './state'
import { getSettings } from './lib/settings'
import { manager } from './lib/xray/manager'
import { downloadUpdate, installNow, runUpdateCheck } from './lib/updater'
import { log } from './lib/logger'
import type { ConnectionState } from '../shared/bridge'

const SCOPE = 'tray'

let tray: Tray | null = null
let mainWindow: BrowserWindow | null = null
let quitRequested = false
let quitHandler: (() => void) | null = null

/** Tray strings follow the app language (fa / en / tr). */
const STATE_LABEL: Record<string, Record<ConnectionState, string>> = {
  fa: {
    idle: 'متصل نیست',
    preparing: 'در حال آماده‌سازی',
    starting: 'در حال راه‌اندازی پروکسی',
    connected: 'متصل',
    stopping: 'در حال قطع',
    error: 'خطا',
    'core-missing': 'هستهٔ Xray نصب نشده'
  },
  en: {
    idle: 'Not connected',
    preparing: 'Preparing',
    starting: 'Starting proxy',
    connected: 'Connected',
    stopping: 'Disconnecting',
    error: 'Error',
    'core-missing': 'Xray core not installed'
  },
  tr: {
    idle: 'Bağlı değil',
    preparing: 'Hazırlanıyor',
    starting: 'Proxy başlatılıyor',
    connected: 'Bağlı',
    stopping: 'Bağlantı kesiliyor',
    error: 'Hata',
    'core-missing': 'Xray çekirdeği kurulu değil'
  }
}

/** Tray strings follow the app language (fa / en / tr). */
type TrayText = {
  connect: string
  disconnect: string
  open: string
  quit: string
  panic: string
  profiles: string
  noProfiles: string
  checkUpdate: string
  updateAvailable: (version: string) => string
  updateDownloading: string
  updateInstall: (version: string) => string
}

const TRAY_TEXT: Record<string, TrayText> = {
  fa: {
    connect: 'اتصال',
    disconnect: 'قطع اتصال',
    open: 'باز کردن پنجره',
    quit: 'خروج',
    panic: 'قطع اضطراری',
    profiles: 'پروفایل‌ها',
    noProfiles: 'پروفایلی ذخیره نشده',
    checkUpdate: 'بررسی نسخهٔ جدید',
    updateAvailable: (version) => `دانلود نسخهٔ ${version}`,
    updateDownloading: 'در حال دانلود به‌روزرسانی…',
    updateInstall: (version) => `نصب نسخهٔ ${version}`
  },
  en: {
    connect: 'Connect',
    disconnect: 'Disconnect',
    open: 'Open window',
    quit: 'Quit',
    panic: 'Panic disconnect',
    profiles: 'Profiles',
    noProfiles: 'No profiles saved',
    checkUpdate: 'Check for updates',
    updateAvailable: (version) => `Download ${version}`,
    updateDownloading: 'Downloading update…',
    updateInstall: (version) => `Install ${version}`
  },
  tr: {
    connect: 'Bağlan',
    disconnect: 'Bağlantıyı kes',
    open: 'Pencereyi aç',
    quit: 'Çık',
    panic: 'Acil kesme',
    profiles: 'Profiller',
    noProfiles: 'Kayıtlı profil yok',
    checkUpdate: 'Güncellemeleri denetle',
    updateAvailable: (version) => `${version} sürümünü indir`,
    updateDownloading: 'Güncelleme indiriliyor…',
    updateInstall: (version) => `${version} sürümünü kur`
  }
}

/**
 * Applying a profile lives in `ipc.ts` (it owns the settings patch and the
 * tunnel rebuild). The tray registers for it instead of importing it, so the
 * two modules cannot form a cycle.
 */
let profileSelect: ((id: string) => void) | null = null

export function setProfileSelectHandler(handler: (id: string) => void): void {
  profileSelect = handler
}

function trayLang(): Lang {
  const lang = getSettings().language
  return lang === 'en' || lang === 'tr' ? lang : 'fa'
}

/**
 * Swap the tray image for the active theme's variant, falling back to the
 * brand icon when the themed set is not shipped (or cannot be decoded).
 */
export function refreshTrayIcon(): void {
  if (!tray || tray.isDestroyed()) return
  const themed = themeTrayIconPath()
  const image = nativeImage.createFromPath(themed ?? iconPath())
  if (!image.isEmpty()) tray.setImage(image)
}

function iconPath(): string {
  const dir = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build')
  return join(dir, app.isPackaged ? 'tray.ico' : 'tray.png')
}

export function initTray(win: BrowserWindow, onQuit: () => void): void {
  mainWindow = win
  quitHandler = onQuit
  try {
    const image = nativeImage.createFromPath(iconPath())
    tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image)
  } catch (err) {
    log.warn(SCOPE, 'tray could not be created', err)
    return
  }
  rebuildMenu()
  tray.on('click', () => showWindow())
  tray.on('double-click', () => showWindow())
}

/**
 * The parts of app state the tray menu actually shows.
 *
 * A download reports progress several times a second and every report
 * broadcasts state, so rebuilding the whole native menu on each one is pure
 * waste — and on Windows `setContextMenu` is not free. Anything the menu does
 * not render (bytes, speed, notes, the check timestamp) is deliberately absent
 * from this signature, so those changes repaint nothing.
 */
function menuSignature(): string {
  const state = getState()
  const update = state.update
  return [
    state.connection,
    update.checking,
    update.downloading,
    update.ready,
    update.availableVersion ?? '',
    update.downloadedVersion ?? '',
    trayLang()
  ].join('|')
}

let lastSignature: string | null = null

/**
 * Rebuild only when the menu would look different. Called from the state
 * subscription; explicit call sites (a profile applied, a language changed)
 * keep using `rebuildMenu()` because the user just acted and expects an answer.
 */
export function rebuildMenuIfChanged(): void {
  const signature = menuSignature()
  if (signature === lastSignature) return
  rebuildMenu()
}

export function rebuildMenu(): void {
  if (!tray || tray.isDestroyed()) return
  lastSignature = menuSignature()
  const state = getState()
  const connected = state.connection === 'connected'
  const labels = STATE_LABEL[trayLang()] ?? STATE_LABEL.fa
  const text = TRAY_TEXT[trayLang()] ?? TRAY_TEXT.fa
  const { profiles, activeId } = getProfiles()
  const lang = trayLang()
  const menu = Menu.buildFromTemplate([
    {
      label: `Naxlo — ${labels[state.connection]}`,
      enabled: false
    },
    { type: 'separator' },
    {
      label: text.connect,
      enabled: !connected && state.connection !== 'starting' && state.connection !== 'preparing',
      click: () => void manager.connect()
    },
    {
      label: text.disconnect,
      enabled: connected || state.connection === 'error',
      click: () => void manager.disconnect()
    },
    // Saved profiles, one click away. Radio items show which one is active;
    // applying one that would rebuild a live tunnel asks in the window first.
    ...(profiles.length > 0
      ? ([
          { type: 'separator' },
          {
            label: text.profiles,
            submenu: profiles.map<MenuItemConstructorOptions>((profile) => ({
              label: pickL(profile.name, lang),
              type: 'radio',
              checked: profile.id === activeId,
              click: () => profileSelect?.(profile.id)
            }))
          }
        ] as MenuItemConstructorOptions[])
      : []),
    // Self-update without opening the window: a staged build installs, an
    // offered one downloads, and a check is always one click away.
    ...updateItems(text),
    { type: 'separator' },
    { label: text.open, click: () => showWindow() },
    {
      label: text.quit,
      click: () => {
        quitRequested = true
        quitHandler?.()
      }
    }
  ])
  tray.setContextMenu(menu)
  tray.setToolTip(`Naxlo — ${labels[state.connection]}`)
}

/**
 * The update block of the tray menu, derived from live app state.
 *
 * Exactly one actionable line is shown: install when a build is staged,
 * download when one is offered, otherwise check. A disabled line while the
 * downloader works keeps the menu honest instead of starting a second fetch.
 */
function updateItems(text: TrayText): MenuItemConstructorOptions[] {
  const update = getState().update
  const items: MenuItemConstructorOptions[] = [{ type: 'separator' }]
  if (update.ready && update.downloadedVersion) {
    items.push({
      label: text.updateInstall(update.downloadedVersion),
      click: () => installNow()
    })
    return items
  }
  if (update.availableVersion && !update.downloading) {
    items.push({
      label: text.updateAvailable(update.availableVersion),
      click: () => void downloadUpdate()
    })
    return items
  }
  if (update.downloading) {
    items.push({ label: text.updateDownloading, enabled: false })
    return items
  }
  items.push({
    label: text.checkUpdate,
    enabled: !update.checking,
    click: () => void runUpdateCheck('manual')
  })
  return items
}

/** Re-point the tray at a freshly created window (macOS activate). */
export function setTrayWindow(win: BrowserWindow): void {
  mainWindow = win
}

export function showWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

export function isQuitRequested(): boolean {
  return quitRequested
}

export function setQuitRequested(value: boolean): void {
  quitRequested = value
}

export function destroyTray(): void {
  // A tray created again later (macOS relaunch, theme switch) starts fresh.
  lastSignature = null
  try {
    tray?.destroy()
  } catch {
    /* ignore */
  }
  tray = null
}
