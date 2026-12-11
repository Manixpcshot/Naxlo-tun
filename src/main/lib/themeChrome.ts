/**
 * Per-theme window and tray icons.
 *
 * `scripts/make-theme-icons.mjs` renders the brand mark once per palette into
 * `build/themes/`, and the packager copies that folder next to the app, so the
 * taskbar and tray entry follow the appearance setting. The `dark` set is
 * pixel-identical to the shipped brand icon, and anything missing simply
 * keeps the icon that is already set.
 */
import { app, nativeImage, type BrowserWindow } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { log } from './logger'
import { getSettings } from './settings'
import { themeMeta } from '../../shared/themes'

const SCOPE = 'theme-chrome'

/** `build/themes` in dev, `<resources>/themes` inside a packaged app. */
export function themeAssetsDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'themes') : join(app.getAppPath(), 'build', 'themes')
}

export function themeWindowIconPath(): string | null {
  const path = join(themeAssetsDir(), `${themeMeta(getSettings().theme).id}.png`)
  return existsSync(path) ? path : null
}

export function themeTrayIconPath(): string | null {
  const dir = themeAssetsDir()
  const two = join(dir, `${themeMeta(getSettings().theme).id}-tray@2x.png`)
  if (existsSync(two)) return two
  const one = join(dir, `${themeMeta(getSettings().theme).id}-tray.png`)
  return existsSync(one) ? one : null
}

/** Repaint the window icon for the active theme. */
export function applyThemeWindowIcon(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  const path = themeWindowIconPath()
  if (!path) return
  try {
    const image = nativeImage.createFromPath(path)
    if (!image.isEmpty()) win.setIcon(image)
  } catch (err) {
    log.warn(SCOPE, 'could not apply the themed window icon', err)
  }
}

