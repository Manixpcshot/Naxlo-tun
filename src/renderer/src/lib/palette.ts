/**
 * Command-palette matching.
 *
 * The palette is the one place where a Persian UI has to answer an English
 * query (and the other way round): every command carries all of its spellings,
 * and the scoring below decides which of them the user meant. This module is
 * pure — no React, no DOM, no bridge — so the ranking rules are unit-tested
 * instead of being clicked through by hand.
 */
import { normaliseForSearch } from './format'

/** How many results are shown before the list has to be narrowed by typing. */
export const PALETTE_LIMIT = 12
/** Recently used commands, shown first while the query is empty. */
export const RECENT_LIMIT = 5
export const RECENT_STORAGE_KEY = 'naxlo-palette-recent'

const EXACT = 100
const PREFIX = 80
const WORD_START = 60
const CONTAINS = 40
const SUBSEQUENCE = 20

/** Anything that separates words in a label, in any of the three languages. */
const WORD_SEPARATORS = /[\s:·•—–\-_/()]+/

/** Are all of `needle`'s characters present in `haystack`, in order? */
function isSubsequence(needle: string, haystack: string): boolean {
  let at = 0
  for (const char of haystack) {
    if (char === needle[at]) at += 1
    if (at >= needle.length) return true
  }
  return at >= needle.length
}

/**
 * How well one spelling answers the query. `0` means "not a match"; an empty
 * query matches everything at `1`, so ordering (recents, then the registry's
 * own order) decides what an untyped palette shows.
 */
export function scoreQuery(query: string, haystack: string): number {
  const needle = normaliseForSearch(query)
  const text = normaliseForSearch(haystack)
  if (!needle) return text ? 1 : 0
  if (!text) return 0
  if (text === needle) return EXACT
  if (text.startsWith(needle)) return PREFIX
  if (text.split(WORD_SEPARATORS).some((word) => word.startsWith(needle))) return WORD_START
  if (text.includes(needle)) return CONTAINS
  // Letters in order but not adjacent — "srv" for "servers", "تنظیم" for a
  // longer phrase. Weak, but it is what makes a short query still useful.
  if (isSubsequence(needle, text)) return SUBSEQUENCE
  return 0
}

/** The best score across every spelling of one item. */
export function bestScore(query: string, haystacks: readonly string[]): number {
  let best = 0
  for (const haystack of haystacks) {
    const score = scoreQuery(query, haystack)
    if (score > best) best = score
  }
  return best
}

export interface Rankable {
  id: string
}

/** Where an id sits in the recents list; items never used sort last, stably. */
function recentWeight(id: string, recents: readonly string[]): number {
  const at = recents.indexOf(id)
  return at < 0 ? recents.length : at
}

/**
 * Rank the registry against a query. Ties break towards the recently used, and
 * then towards the order the registry was built in — so an untyped palette is
 * grouped and predictable rather than arbitrary.
 */
export function rankItems<T extends Rankable>(
  items: readonly T[],
  query: string,
  haystacksOf: (item: T) => readonly string[],
  recents: readonly string[] = [],
  limit: number = PALETTE_LIMIT
): T[] {
  const scored = items
    .map((item, index) => ({ item, index, score: bestScore(query, haystacksOf(item)) }))
    .filter((entry) => entry.score > 0)
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      recentWeight(a.item.id, recents) - recentWeight(b.item.id, recents) ||
      a.index - b.index
  )
  return scored.slice(0, Math.max(0, limit)).map((entry) => entry.item)
}

/**
 * Read the stored recents. Anything that is not a list of strings — or an id
 * the registry no longer knows (a deleted profile, a renamed theme) — is
 * dropped, because a stale entry would be a result that does nothing.
 */
export function readRecents(raw: string | null, known: readonly string[] = []): string[] {
  if (!raw) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const out: string[] = []
  for (const entry of parsed) {
    if (typeof entry !== 'string' || !entry) continue
    if (known.length > 0 && !known.includes(entry)) continue
    if (!out.includes(entry)) out.push(entry)
    if (out.length >= RECENT_LIMIT) break
  }
  return out
}

/** Put a used command at the front, without growing past the cap. */
export function pushRecent(recents: readonly string[], id: string): string[] {
  return [id, ...recents.filter((entry) => entry !== id)].slice(0, RECENT_LIMIT)
}

/** `{name}` substitution, for labels that carry a profile or theme name. */
export function fillTemplate(text: string, vars: Record<string, string | number>): string {
  let out = text
  for (const [name, value] of Object.entries(vars)) {
    out = out.split(`{${name}}`).join(String(value))
  }
  return out
}
