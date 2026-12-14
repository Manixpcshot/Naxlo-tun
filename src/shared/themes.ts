/**
 * Appearance themes.
 *
 * A theme is a *surface palette* — background, elevation, borders and text —
 * while the accent stays a separate choice (`settings.accent`), so all ten
 * themes work with all five accents. `dark` is the signature near-black look
 * and stays the default; the other nine are opt-in from Settings.
 *
 * The registry lives in `src/shared` because three places need it: the
 * renderer (labels + the `data-theme` / `data-kind` attributes), the Electron
 * main process (the window's pre-paint colour) and the tests.
 */
import { L, type LString } from './i18n'

export type ThemeKind = 'dark' | 'light'

/**
 * Two families share one registry. `colour` themes are flat surface palettes;
 * `photo` themes are the same contract plus a bundled photograph that the app
 * draws behind its glass surfaces — the picker shows the photo itself, so what
 * you see in the card is literally what the window looks like.
 */
export type ThemeFamily = 'colour' | 'photo'

export const THEME_IDS = [
  'dark',
  'midnight',
  'graphite',
  'noir',
  'forest',
  'ember',
  'plum',
  'light',
  'paper',
  'frost',
  // The photo family: each one ships a real photograph as its background.
  'skyline',
  'aurora',
  'damavand',
  'dune',
  'caspian',
  'hyrcanian'
] as const

export type ThemeId = (typeof THEME_IDS)[number]

export interface ThemeMeta {
  id: ThemeId
  /** Drives `html[data-kind]`, which carries the shared light/dark overrides. */
  kind: ThemeKind
  /** Which half of the Settings appearance page this theme lives in. */
  family: ThemeFamily
  label: LString
  /**
   * Pre-paint colour for the native window (Electron `backgroundColor`,
   * Tauri `app.windows[].backgroundColor`) so a booting app never flashes a
   * colour the theme does not use.
   */
  background: string
  /** Picker preview: base, raised surface and the text colour on top of it. */
  swatch: { base: string; raised: string; text: string }
}

export const THEMES: readonly ThemeMeta[] = [
  {
    id: 'dark',
    family: 'colour',
    kind: 'dark',
    label: L('شب (پیش‌فرض)', 'Night (default)', 'Gece (varsayılan)'),
    background: '#05060a',
    swatch: { base: '#05060a', raised: '#0a0c12', text: '#e9edf3' }
  },
  {
    id: 'midnight',
    family: 'colour',
    kind: 'dark',
    label: L('نیمه‌شب', 'Midnight', 'Gece yarısı'),
    background: '#04060e',
    swatch: { base: '#04060e', raised: '#0a1020', text: '#e6ecff' }
  },
  {
    id: 'graphite',
    family: 'colour',
    kind: 'dark',
    label: L('گرافیت', 'Graphite', 'Grafit'),
    background: '#07070a',
    swatch: { base: '#07070a', raised: '#101014', text: '#ececee' }
  },
  {
    id: 'noir',
    family: 'colour',
    kind: 'dark',
    label: L('مشکی مطلق', 'Noir (pure black)', 'Noir (saf siyah)'),
    background: '#000000',
    swatch: { base: '#000000', raised: '#0b0b0b', text: '#f4f4f4' }
  },
  {
    id: 'forest',
    family: 'colour',
    kind: 'dark',
    label: L('جنگل', 'Forest', 'Orman'),
    background: '#040906',
    swatch: { base: '#040906', raised: '#0a130e', text: '#e6f2ea' }
  },
  {
    id: 'ember',
    family: 'colour',
    kind: 'dark',
    label: L('اخگر', 'Ember', 'Kor'),
    background: '#0a0705',
    swatch: { base: '#0a0705', raised: '#14100b', text: '#f6ece2' }
  },
  {
    id: 'plum',
    family: 'colour',
    kind: 'dark',
    label: L('ارغوانی', 'Plum', 'Erik'),
    background: '#08050d',
    swatch: { base: '#08050d', raised: '#110b1a', text: '#efe8f7' }
  },
  {
    id: 'light',
    family: 'colour',
    kind: 'light',
    label: L('روز', 'Day', 'Gündüz'),
    background: '#f4f6fa',
    swatch: { base: '#f4f6fa', raised: '#ffffff', text: '#10151f' }
  },
  {
    id: 'paper',
    family: 'colour',
    kind: 'light',
    label: L('کاغذ', 'Paper', 'Kâğıt'),
    background: '#f7f3ea',
    swatch: { base: '#f7f3ea', raised: '#fffdf8', text: '#23201a' }
  },
  {
    id: 'frost',
    family: 'colour',
    kind: 'light',
    label: L('یخبندان', 'Frost', 'Buz'),
    background: '#eef3f8',
    swatch: { base: '#eef3f8', raised: '#ffffff', text: '#0f1a26' }
  },
  {
    id: 'skyline',
    family: 'photo',
    kind: 'dark',
    label: L('خط آسمان', 'Skyline', 'Silüet'),
    background: '#070b14',
    swatch: { base: '#070b14', raised: '#0d1420', text: '#e8eef8' }
  },
  {
    id: 'aurora',
    family: 'photo',
    kind: 'dark',
    label: L('شفق قطبی', 'Aurora', 'Kutup ışığı'),
    background: '#04100c',
    swatch: { base: '#04100c', raised: '#0a1a14', text: '#e4f5ec' }
  },
  {
    id: 'damavand',
    family: 'photo',
    kind: 'dark',
    label: L('دماوند', 'Damavand', 'Demavend'),
    background: '#0a1220',
    swatch: { base: '#0a1220', raised: '#101a2c', text: '#e7edf7' }
  },
  {
    id: 'dune',
    family: 'photo',
    kind: 'dark',
    label: L('کویر', 'Dune', 'Kumul'),
    background: '#120c07',
    swatch: { base: '#120c07', raised: '#1c140c', text: '#f7ecdf' }
  },
  {
    id: 'caspian',
    family: 'photo',
    kind: 'dark',
    label: L('خزر', 'Caspian', 'Hazar'),
    background: '#060d13',
    swatch: { base: '#060d13', raised: '#0b1620', text: '#e4edf4' }
  },
  {
    id: 'hyrcanian',
    family: 'photo',
    kind: 'dark',
    label: L('هیرکانی', 'Hyrcanian', 'Hirkan'),
    background: '#08100a',
    swatch: { base: '#08100a', raised: '#0e1a10', text: '#e6f1e7' }
  }
]

/** The photo half of the appearance page, in registry order. */
export const PHOTO_THEME_IDS: readonly ThemeId[] = THEMES.filter(
  (theme) => theme.family === 'photo'
).map((theme) => theme.id)

/** The flat-palette half of the appearance page, in registry order. */
export const COLOUR_THEME_IDS: readonly ThemeId[] = THEMES.filter(
  (theme) => theme.family === 'colour'
).map((theme) => theme.id)

/**
 * `localStorage` key the renderer mirrors the active theme into. A webview
 * shows its window before the React bundle has parsed, so the Tauri shell's
 * pre-paint script reads this to paint the stored theme's colour on the very
 * first frame instead of the default one (see `tauri/ui/index.html`).
 */
export const THEME_STORAGE_KEY = 'naxlo-theme'

const BY_ID = new Map<string, ThemeMeta>(THEMES.map((theme) => [theme.id, theme]))

/** True for every id this build knows; used to validate stored settings. */
export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && BY_ID.has(value)
}

/** Unknown or legacy values fall back to the signature dark theme. */
export function themeMeta(id: string | null | undefined): ThemeMeta {
  return (isThemeId(id) ? BY_ID.get(id) : undefined) ?? BY_ID.get('dark')!
}

export function themeKind(id: string | null | undefined): ThemeKind {
  return themeMeta(id).kind
}

/** Native window pre-paint colour for a theme id. */
export function themeBackground(id: string | null | undefined): string {
  return themeMeta(id).background
}
