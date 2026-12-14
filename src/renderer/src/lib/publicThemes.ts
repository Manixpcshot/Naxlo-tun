/**
 * Public themes — the community catalogue the app downloads at runtime.
 *
 * Built-in themes ship inside the installer and therefore need a release to
 * change. Public themes live on the project's own host, in the same folder
 * the website serves (`vpn.naxlo.ir/file/theme/`), and anyone with the admin
 * panel can publish one without touching this repository. The app fetches
 * `index.json`, shows the photographs in the Themes page, and applies the
 * chosen one by deriving its whole surface palette from four numbers in the
 * catalogue entry — so a public theme costs the bundle nothing.
 *
 * The choice is this device's own: it lives in `localStorage`, never in
 * `settings.json`, because the four clients share that file and three of them
 * (Rust, Android, and a newer/older build) have no business rejecting an id
 * they cannot know. A cached copy of the entry keeps the colours working
 * offline; only the photograph itself needs the network, and without it the
 * palette still paints.
 */

/** Where the catalogue lives — the same domain the website is served from. */
export const PUBLIC_THEMES_URL = 'https://vpn.naxlo.ir/file/theme/index.json'
/** Asset urls in the catalogue are relative to this base. */
export const PUBLIC_THEMES_BASE = 'https://vpn.naxlo.ir/file/theme/'

/** The applied public theme's id, mirrored for the next cold start. */
export const PUBLIC_THEME_STORAGE_KEY = 'naxlo-public-theme'
/** A cached copy of the applied entry, so an offline boot still has colours. */
export const PUBLIC_THEME_DEF_KEY = 'naxlo-public-theme-def'

/**
 * The user's standing budget: everything the theme system puts on disk or in
 * the bundle stays under five megabytes. A single public wallpaper that
 * exceeds its share is refused rather than trimmed, because a silently
 * re-encoded photograph is no longer the one its author published.
 */
export const PUBLIC_WALLPAPER_MAX_BYTES = 800_000
export const PUBLIC_THEME_BUDGET_BYTES = 5_000_000

export interface PublicThemeName {
  fa: string
  en: string
  tr?: string
}

export interface PublicTheme {
  id: string
  name: PublicThemeName
  /** Relative to `PUBLIC_THEMES_BASE`. */
  wallpaper: string
  preview: string
  /** Pre-paint / fallback colour, `#rrggbb`. */
  background: string
  /** Text colour on top of the glass, `#rrggbb`. */
  text: string
  /** Surface tint as an `r, g, b` triple. */
  tint: string
  /** Scrim colour as an `r, g, b` triple. */
  scrim: string
}

export interface PublicCatalogue {
  version: number
  updated: string
  themes: PublicTheme[]
}

/* ------------------------------------------------------------ validation */

const HEX = /^#[0-9a-f]{6}$/i
const TRIPLE = /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/
const SAFE_PATH = /^[a-z0-9][a-z0-9-]{0,63}\.webp$/

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * The catalogue is remote input, so nothing is trusted: a malformed entry is
 * dropped, never rendered, and the rest of the list still applies. Asset
 * paths must be plain `id.webp` filenames — no slashes, no query strings —
 * because they are joined onto the base url.
 */
export function parseCatalogue(raw: unknown): PublicTheme[] {
  const list = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).themes : undefined
  if (!Array.isArray(list)) return []
  const out: PublicTheme[] = []
  const seen = new Set<string>()
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const id = str(item.id).toLowerCase()
    const name = item.name && typeof item.name === 'object' ? (item.name as Record<string, unknown>) : null
    const fa = str(name?.fa)
    const en = str(name?.en)
    const tr = str(name?.tr)
    const wallpaper = str(item.wallpaper)
    const preview = str(item.preview)
    const background = str(item.background)
    const text = str(item.text)
    const tint = str(item.tint)
    const scrim = str(item.scrim)
    if (!id || seen.has(id)) continue
    if (!fa || !en) continue
    if (!SAFE_PATH.test(wallpaper) || !SAFE_PATH.test(preview)) continue
    if (!HEX.test(background) || !HEX.test(text)) continue
    if (!TRIPLE.test(tint) || !TRIPLE.test(scrim)) continue
    seen.add(id)
    out.push({ id, name: { fa, en, tr: tr || undefined }, wallpaper, preview, background, text, tint, scrim })
  }
  return out
}

export function resolveAsset(path: string): string {
  return PUBLIC_THEMES_BASE + path
}

/* ------------------------------------------------------- colour helpers */

function channels(hex: string): [number, number, number] {
  const value = hex.replace('#', '')
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)]
}

function toHex(rgb: [number, number, number]): string {
  return (
    '#' +
    rgb
      .map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0'))
      .join('')
  )
}

/** Linear mix of two hex colours; `t = 0` is `a`, `t = 1` is `b`. */
export function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = channels(a)
  const [br, bg, bb] = channels(b)
  return toHex([ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t])
}

/**
 * The whole dark-family token set, derived from the four numbers a catalogue
 * entry carries. The formulas mirror the `[data-theme]` photo blocks in
 * `themes.css`, so a public theme and a built-in one of the same colours are
 * indistinguishable — except that this one arrives over the network.
 */
export function publicThemeVars(theme: PublicTheme): Record<string, string> {
  const { background, text, tint, scrim } = theme
  const raised = mix(background, text, 0.07)
  return {
    '--bg': background,
    '--bg-deep': mix(background, '#000000', 0.45),
    '--bg-elevated': raised,
    '--surface': `rgba(${tint}, 0.07)`,
    '--surface-hover': `rgba(${tint}, 0.11)`,
    '--surface-active': `rgba(${tint}, 0.15)`,
    '--border': `rgba(${tint}, 0.12)`,
    '--border-strong': `rgba(${tint}, 0.2)`,
    '--text': text,
    '--text-dim': mix(text, background, 0.35),
    '--text-mute': mix(text, background, 0.6),
    '--wash-b': `rgba(${tint}, 0.05)`,
    '--aurora-b': `rgba(${tint}, 0.16)`,
    '--aurora-vignette': `rgba(${scrim}, 0.6)`,
    '--power-disc-hi': mix(background, text, 0.1),
    '--power-disc-lo': background,
    '--modal-hi': mix(background, text, 0.09),
    '--modal-lo': mix(background, '#000000', 0.35),
    '--log-core': mix(text, background, 0.25),
    '--wallpaper-scrim': `linear-gradient(180deg, rgba(${scrim}, 0.84) 0%, rgba(${scrim}, 0.52) 42%, rgba(${scrim}, 0.78) 100%)`,
    'color-scheme': 'dark'
  }
}

/* ------------------------------------------------------- apply + storage */

const APPLIED_VARS = Object.keys(publicThemeVars({
  id: 'x',
  name: { fa: 'x', en: 'x' },
  wallpaper: 'x.webp',
  preview: 'x.webp',
  background: '#000000',
  text: '#ffffff',
  tint: '0, 0, 0',
  scrim: '0, 0, 0'
}))

/**
 * Paint a public theme over whatever built-in theme is active, or peel it off
 * again with `null`. Inline custom properties on `<html>` win over every
 * stylesheet, which is exactly the precedence a downloaded theme needs.
 */
export function applyPublicTheme(theme: PublicTheme | null): void {
  const root = document.documentElement
  for (const name of APPLIED_VARS) root.style.removeProperty(name)
  if (!theme) {
    delete root.dataset.publicTheme
    return
  }
  const vars = publicThemeVars(theme)
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)
  root.dataset.publicTheme = theme.id
}

export function readStoredPublicTheme(): { id: string; def: PublicTheme | null } | null {
  try {
    const id = window.localStorage.getItem(PUBLIC_THEME_STORAGE_KEY)
    if (!id) return null
    const cached = window.localStorage.getItem(PUBLIC_THEME_DEF_KEY)
    if (!cached) return { id, def: null }
    const [parsed] = parseCatalogue({ themes: [JSON.parse(cached)] })
    return parsed && parsed.id === id ? { id, def: parsed } : { id, def: null }
  } catch {
    return null
  }
}

export function storePublicTheme(theme: PublicTheme | null): void {
  try {
    if (!theme) {
      window.localStorage.removeItem(PUBLIC_THEME_STORAGE_KEY)
      window.localStorage.removeItem(PUBLIC_THEME_DEF_KEY)
      return
    }
    window.localStorage.setItem(PUBLIC_THEME_STORAGE_KEY, theme.id)
    window.localStorage.setItem(PUBLIC_THEME_DEF_KEY, JSON.stringify(theme))
  } catch {
    /* private mode: the theme still applies for this session */
  }
}

/* ---------------------------------------------------------------- fetch */

let inflight: Promise<PublicTheme[]> | null = null

/**
 * The catalogue, fetched once per session. Failures resolve to an empty list
 * rather than rejecting: the Themes page shows its offline notice, and a
 * cached theme keeps working.
 */
export function fetchPublicThemes(): Promise<PublicTheme[]> {
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const response = await fetch(PUBLIC_THEMES_URL, { cache: 'no-cache' })
      if (!response.ok) return []
      return parseCatalogue(await response.json())
    } catch {
      return []
    }
  })()
  return inflight
}

/** Test hook: forget the session cache so a suite can fetch twice. */
export function resetPublicThemeCache(): void {
  inflight = null
}
