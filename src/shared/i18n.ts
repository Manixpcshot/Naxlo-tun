/**
 * Bilingual strings (Persian / English).
 *
 * Everything user-facing that originates in the main process is wrapped with
 * `L(fa, en)` so the renderer can render it in the active language. Errors that
 * must survive IPC use `AppError`, whose payload travels inside the envelope.
 */

/**
 * Mirrors the effective UI language into `localStorage` so both entry points can
 * pre-paint the right `lang`/`dir` before React boots — the same trick
 * `THEME_STORAGE_KEY` uses for the palette. Without it the documents' hardcoded
 * `lang="fa" dir="rtl"` flashed an English or Turkish layout sideways.
 */
export const LANG_STORAGE_KEY = 'naxlo-language'

export type Lang = 'fa' | 'en' | 'tr'

import { TR_MAIN } from './i18n-tr-main'

export interface LString {
  fa: string
  en: string
  /** Turkish variant; optional — the renderer falls back to English. */
  tr?: string
}

/**
 * Wrap a main-process string. Static English texts are matched against the
 * generated Turkish table; interpolated strings should pass `tr` explicitly.
 */
export const L = (fa: string, en: string, tr?: string): LString => {
  const value = tr ?? TR_MAIN[en]
  return value ? { fa, en, tr: value } : { fa, en }
}

/**
 * Map an OS / BCP-47 locale tag onto the languages Naxlo ships.
 *
 * Used on the very first launch only: an English or Turkish desktop should not
 * open in Persian and force the user to hunt for the language switch. Every
 * later launch reads the stored choice, and Persian stays the fallback.
 */
export function languageFromLocale(tag: string | null | undefined): Lang {
  const code = (tag ?? '').toLowerCase().replace('_', '-')
  if (code.startsWith('en')) return 'en'
  if (code.startsWith('tr')) return 'tr'
  return 'fa'
}

export function isLString(value: unknown): value is LString {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as LString).fa === 'string' &&
    typeof (value as LString).en === 'string'
  )
}

export function pickL(value: string | LString | null | undefined, lang: Lang): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  // Turkish falls back to English when no translation is registered. An
  // unexpected language (a settings file edited by hand) falls back to Persian
  // rather than indexing a column that does not exist and rendering `undefined`
  // in a native dialog — `l10n::pick` on the Rust side does the same.
  if (lang === 'tr') return value.tr ?? value.en
  if (lang === 'en') return value.en
  return value.fa
}

/**
 * Build a localized message around a fragment that may itself be localized —
 * a probe error from `net.ts`, a stored `unsupportedReason`, an `AppError`
 * payload. A plain-string fragment (technical detail such as
 * `ECONNREFUSED 127.0.0.1:10809`) is used verbatim in all three languages,
 * which is what a mixed-language message used to be anyway.
 */
export function composeL(
  fragment: string | LString | null | undefined,
  templates: { fa: (value: string) => string; en: (value: string) => string; tr: (value: string) => string }
): LString {
  const part = (which: 'fa' | 'en' | 'tr'): string => {
    if (fragment === null || fragment === undefined) return ''
    if (typeof fragment === 'string') return fragment
    if (which === 'tr') return fragment.tr ?? fragment.en
    return fragment[which]
  }
  return { fa: templates.fa(part('fa')), en: templates.en(part('en')), tr: templates.tr(part('tr')) }
}

/** Error with a bilingual message; `message` stays Persian for legacy paths. */
export class AppError extends Error {
  readonly localized: LString
  constructor(localized: LString) {
    super(localized.fa)
    this.name = 'AppError'
    this.localized = localized
  }
}

export function toLString(error: unknown): LString {
  if (error instanceof AppError) return error.localized
  if (isLString(error)) return error
  if (error instanceof Error) {
    const message = error.message
    return { fa: message, en: message }
  }
  const text = String(error)
  return { fa: text, en: text }
}
