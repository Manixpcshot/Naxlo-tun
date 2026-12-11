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
  'frost'
] as const

export type ThemeId = (typeof THEME_IDS)[number]

export interface ThemeMeta {
  id: ThemeId
  /** Drives `html[data-kind]`, which carries the shared light/dark overrides. */
  kind: ThemeKind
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
    kind: 'dark',
    label: L('شب (پیش‌فرض)', 'Night (default)', 'Gece (varsayılan)'),
    background: '#05060a',
    swatch: { base: '#05060a', raised: '#0a0c12', text: '#e9edf3' }
  },
  {
    id: 'midnight',
    kind: 'dark',
    label: L('نیمه‌شب', 'Midnight', 'Gece yarısı'),
    background: '#04060e',
    swatch: { base: '#04060e', raised: '#0a1020', text: '#e6ecff' }
  },
  {
    id: 'graphite',
    kind: 'dark',
    label: L('گرافیت', 'Graphite', 'Grafit'),
    background: '#07070a',
    swatch: { base: '#07070a', raised: '#101014', text: '#ececee' }
  },
  {
    id: 'noir',
    kind: 'dark',
    label: L('مشکی مطلق', 'Noir (pure black)', 'Noir (saf siyah)'),
    background: '#000000',
    swatch: { base: '#000000', raised: '#0b0b0b', text: '#f4f4f4' }
  },
  {
    id: 'forest',
    kind: 'dark',
    label: L('جنگل', 'Forest', 'Orman'),
    background: '#040906',
    swatch: { base: '#040906', raised: '#0a130e', text: '#e6f2ea' }
  },
  {
    id: 'ember',
    kind: 'dark',
    label: L('اخگر', 'Ember', 'Kor'),
    background: '#0a0705',
    swatch: { base: '#0a0705', raised: '#14100b', text: '#f6ece2' }
  },
  {
    id: 'plum',
    kind: 'dark',
    label: L('ارغوانی', 'Plum', 'Erik'),
    background: '#08050d',
    swatch: { base: '#08050d', raised: '#110b1a', text: '#efe8f7' }
  },
  {
    id: 'light',
    kind: 'light',
    label: L('روز', 'Day', 'Gündüz'),
    background: '#f4f6fa',
    swatch: { base: '#f4f6fa', raised: '#ffffff', text: '#10151f' }
  },
  {
    id: 'paper',
    kind: 'light',
    label: L('کاغذ', 'Paper', 'Kâğıt'),
    background: '#f7f3ea',
    swatch: { base: '#f7f3ea', raised: '#fffdf8', text: '#23201a' }
  },
  {
    id: 'frost',
    kind: 'light',
    label: L('یخبندان', 'Frost', 'Buz'),
    background: '#eef3f8',
    swatch: { base: '#eef3f8', raised: '#ffffff', text: '#0f1a26' }
  }
]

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
