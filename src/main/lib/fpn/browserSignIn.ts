/**
 * The embedded-browser sign-in, for accounts the password form cannot reach.
 *
 * Some Firefox Accounts demand a CAPTCHA, a recovery code, or a confirmation link clicked
 * in a real browser. Rather than reimplementing any of that, Naxlo opens Mozilla's own
 * sign-in page in a dedicated window and listens for the WebChannel message Firefox itself
 * uses to hand a session back to the browser (`fxaccounts:login`). The session token in
 * that message is everything the OAuth exchange needs.
 *
 * The window runs in its own session partition, so its cookies never mix with anything
 * else, and it is destroyed as soon as the token arrives or the user closes it.
 *
 * The token is captured with a script injected into the page's own world, reporting back
 * over a console message. A preload script cannot see it: with context isolation on, a
 * `CustomEvent.detail` dispatched by the page belongs to the page's world, and an isolated
 * listener receives nothing useful. `executeJavaScript` runs where the event is.
 */

import { BrowserWindow, session } from 'electron'
import { FXA_SIGNIN_URL } from '../../../shared/fpn'
import { L } from '../../../shared/i18n'
import { getSettings } from '../settings'
import { log } from '../logger'
import { fpn } from './engine'

/** Marker prefix the injected page script logs a captured session with. */
export const FPN_SIGNIN_MARKER = 'NAXLO_FPN_SESSION:'
/** How long the window stays open before it gives up on its own. */
export const SIGNIN_WINDOW_TIMEOUT_MS = 10 * 60_000

/** What the page hands back. */
interface CapturedSession {
  email: string
  uid?: string
  sessionToken: string
  keyFetchToken?: string
}

let active: BrowserWindow | null = null

/** Detaches the IPC listener and timeout once the window is done with them. */
let capturedCleanup: (() => void) | null = null

/** `true` while a sign-in window is open. */
export function isSignInOpen(): boolean {
  return active !== null && !active.isDestroyed()
}

/** Closes an open sign-in window without adopting anything. */
export function closeSignIn(): void {
  if (active && !active.isDestroyed()) active.close()
  active = null
}

/**
 * Opens the sign-in window and resolves once the account is stored — or `false` if the
 * user closed it, it timed out, or the exchange failed (the engine has already reported
 * why through its own state).
 */
export async function openBrowserSignIn(parent: BrowserWindow | null): Promise<boolean> {
  if (isSignInOpen()) {
    active?.focus()
    return false
  }

  const language = getSettings().language
  const win = new BrowserWindow({
    width: 520,
    height: 720,
    minWidth: 420,
    minHeight: 560,
    parent: parent ?? undefined,
    modal: false,
    show: false,
    autoHideMenuBar: true,
    title: language === 'fa' ? 'ورود به حساب فایرفاکس' : language === 'tr' ? 'Firefox hesabına giriş' : 'Sign in to Firefox',
    webPreferences: {
      // A separate partition: sign-in cookies must not outlive the flow or leak elsewhere.
      partition: 'persist:naxlo-fpn-signin',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })
  active = win

  // The page is a third-party origin; it gets no menu, no devtools, no new windows.
  win.setMenuBarVisibility(false)
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedSignInUrl(url)) {
      event.preventDefault()
      log.info('fpn', 'sign-in window blocked a navigation away from Mozilla')
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const captured = new Promise<CapturedSession | null>((resolve) => {
    let settled = false
    const finish = (value: CapturedSession | null): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }

    const onConsole = (_event: Electron.Event, _level: number, message: string): void => {
      if (!message.startsWith(FPN_SIGNIN_MARKER)) return
      // Never log the payload itself: it carries a session token.
      const parsed = normalisePayload(message.slice(FPN_SIGNIN_MARKER.length))
      if (parsed) finish(parsed)
    }
    win.webContents.on('console-message', onConsole)

    const timer = setTimeout(() => {
      log.info('fpn', 'sign-in window timed out')
      finish(null)
    }, SIGNIN_WINDOW_TIMEOUT_MS)

    const cleanup = (): void => {
      clearTimeout(timer)
      win.webContents.removeListener('console-message', onConsole)
    }
    win.once('closed', () => finish(null))
    capturedCleanup = cleanup
  })

  await win.loadURL(FXA_SIGNIN_URL).catch((error) => {
    log.info('fpn', `sign-in page failed to load (${describe(error)})`)
  })
  // Injected on every navigation of the flow, because the page reloads between steps.
  win.webContents.on('dom-ready', () => {
    win.webContents.executeJavaScript(SIGNIN_CAPTURE_SCRIPT).catch(() => undefined)
  })
  await win.webContents.executeJavaScript(SIGNIN_CAPTURE_SCRIPT).catch(() => undefined)
  win.once('ready-to-show', () => win.show())

  const sessionData = await captured
  capturedCleanup?.()
  capturedCleanup = null
  closeSignIn()
  if (!sessionData) return false

  log.info('fpn', 'browser sign-in captured a session; exchanging it for tokens')
  const state = await fpn.adoptBrowserSession(
    sessionData.sessionToken,
    sessionData.email,
    sessionData.keyFetchToken
  )
  return state.lastError === null && state.activeAccountId !== null
}

/**
 * Installed in the page's world.
 *
 * Firefox's sign-in page hands the browser a session by dispatching a `WebChannelMessage`
 * CustomEvent; the `fxaccounts:login` command carries the email and the session token. The
 * script reports it through a console message with a fixed prefix, and stays quiet about
 * everything else — including any other command's payload.
 */
const SIGNIN_CAPTURE_SCRIPT = `(function () {
  if (window.__naxloFpnHooked) return;
  window.__naxloFpnHooked = true;
  window.addEventListener('WebChannelMessage', function (event) {
    try {
      var detail = event.detail;
      if (typeof detail === 'string') detail = JSON.parse(detail);
      var message = detail && detail.message ? detail.message : detail;
      if (!message || message.command !== 'fxaccounts:login') return;
      var data = message.data || {};
      if (!data.sessionToken) return;
      console.info('${FPN_SIGNIN_MARKER}' + JSON.stringify({
        email: data.email || '',
        uid: data.uid || '',
        sessionToken: data.sessionToken,
        keyFetchToken: data.keyFetchToken || ''
      }));
    } catch (error) {
      /* a malformed message is simply not the one we want */
    }
  });
})();`

/** Only Mozilla's own sign-in hosts may be loaded in this window. */
export function isAllowedSignInUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    return (
      host === 'accounts.firefox.com' ||
      host.endsWith('.accounts.firefox.com') ||
      host === 'mozilla.org' ||
      host.endsWith('.mozilla.org') ||
      // Identity providers the sign-in page redirects through.
      host === 'accounts.google.com' ||
      host.endsWith('.appleid.apple.com')
    )
  } catch {
    return false
  }
}

/** The WebChannel payload arrives as an object or, on some Electron versions, as JSON. */
function normalisePayload(payload: unknown): CapturedSession | null {
  let value = payload
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown
    } catch {
      return null
    }
  }
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const data = (raw.data ?? raw) as Record<string, unknown>
  const sessionToken = typeof data.sessionToken === 'string' ? data.sessionToken : ''
  const email = typeof data.email === 'string' ? data.email : ''
  if (!sessionToken || !email.includes('@')) return null
  return {
    email: email.toLowerCase(),
    uid: typeof data.uid === 'string' ? data.uid : undefined,
    sessionToken,
    keyFetchToken: typeof data.keyFetchToken === 'string' ? data.keyFetchToken : undefined
  }
}

/** Clears the sign-in partition's cookies, for the "forget this browser session" action. */
export async function clearSignInCookies(): Promise<void> {
  try {
    const partition = session.fromPartition('persist:naxlo-fpn-signin')
    await partition.clearStorageData()
  } catch (error) {
    log.info('fpn', `could not clear the sign-in partition (${describe(error)})`)
  }
}

/** Localised label for the button that opens this window. */
export function browserSignInLabel(): ReturnType<typeof L> {
  return L(
    'ورود از طریق مرورگر',
    'Sign in with a browser',
    'Tarayıcı ile giriş yap'
  )
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
