/**
 * Connection profiles.
 *
 * A profile is a named snapshot of the settings that decide *how* Naxlo
 * connects — local ports, routing, mux, the probe URL — plus, optionally, the
 * appearance (theme + accent) and the set of servers it was captured with.
 * Applying one patches the settings through exactly the same path as the
 * Settings page, so a profile can never bypass validation.
 *
 * Profiles hold no secrets: server *ids* only, never addresses or keys. That
 * keeps them in plain JSON next to `settings.json` while everything identifying
 * stays in the encrypted vault.
 *
 * This module is pure (no Electron, no fs) so the renderer, the main process
 * and the tests all share one definition. `tauri/src/profiles.rs` mirrors it.
 */
import type { LString } from './i18n'
import { isLString } from './i18n'
import type { Settings } from './types'

/** Settings a profile owns. Everything else (language, auto-update, log level)
 *  is a machine/app preference and deliberately stays out of profiles. */
export const PROFILE_SETTING_KEYS = [
  'socksPort',
  'httpPort',
  'listenAddress',
  'applySystemProxy',
  'connectionMode',
  'routeMode',
  'blockAds',
  'muxEnabled',
  'muxConcurrency',
  'allowInsecure',
  'testUrl',
  'autoFailover'
] as const

/** Appearance keys, applied only when the profile's `appearance` flag is on. */
export const PROFILE_APPEARANCE_KEYS = ['theme', 'accent'] as const

export type ProfileSettingKey = (typeof PROFILE_SETTING_KEYS)[number]
export type ProfileAppearanceKey = (typeof PROFILE_APPEARANCE_KEYS)[number]
export type ProfileChangeKey = ProfileSettingKey | ProfileAppearanceKey

export type ProfileSettings = Partial<Pick<Settings, ProfileSettingKey | ProfileAppearanceKey>>

export interface Profile {
  id: string
  name: LString
  settings: ProfileSettings
  /** Vault ids captured with the profile — used for the server filter and to
   *  pick a replacement when the remembered server is gone. */
  serverIds: string[]
  /** The server the profile connects with; `null` keeps whatever is selected. */
  activeServerId: string | null
  /** Whether theme + accent travel with the profile. */
  appearance: boolean
  /**
   * Manual position, 1-based. `0` means "never reordered", so lists written by
   * an older build keep their capture order until the first explicit move —
   * and one move renumbers every entry, making the whole order explicit.
   */
  order: number
  /** When the profile was last applied; `null` when it never was. */
  appliedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface ProfileList {
  profiles: Profile[]
  activeId: string | null
}

/** Which servers a freshly captured profile claims. */
export type ProfileServerScope = 'all' | 'pinned' | 'selected'

export interface ProfileCapture {
  name: LString
  appearance: boolean
  serverScope: ProfileServerScope
}

export interface ProfileApplyReport {
  /** False when the caller still has to confirm (see `needsConfirm`). */
  applied: boolean
  /** True when applying now would rebuild a live tunnel. */
  needsConfirm: boolean
  /** Settings keys this profile actually changes, for the confirmation copy. */
  changes: ProfileChangeKey[]
  /** The settings after a successful apply; `null` when nothing was applied. */
  settings: Settings | null
}

export const PROFILE_LIMITS = {
  /** Twenty is plenty for "work / guest / test"; more becomes a list nobody reads. */
  maxProfiles: 20,
  maxNameChars: 40,
  maxServerIds: 400
} as const

/**
 * Keys whose change means the running tunnel is no longer what the settings
 * describe, so applying while connected has to rebuild it (and therefore has to
 * ask first). Mirrors the reconnect condition in `src/main/ipc.ts`.
 */
export const PROFILE_RECONNECT_KEYS: readonly ProfileChangeKey[] = [
  'socksPort',
  'httpPort',
  'listenAddress',
  'connectionMode',
  'routeMode',
  'blockAds',
  'muxEnabled',
  'muxConcurrency',
  'allowInsecure'
]

export const PROFILE_FALLBACK_NAME: LString = { fa: 'پروفایل', en: 'Profile', tr: 'Profil' }

const SETTING_KEYS: readonly string[] = [...PROFILE_SETTING_KEYS, ...PROFILE_APPEARANCE_KEYS]

/* ------------------------------------------------------------------ ids */

/** Fresh, collision-resistant id. Not secret, but never derived from one. */
export function newProfileId(now = Date.now()): string {
  return `p_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

/* --------------------------------------------------------------- names */

/** Trim, clamp and fall back so a hand-edited file cannot render an empty chip. */
export function clampProfileName(name: unknown, fallback = PROFILE_FALLBACK_NAME): LString {
  const source = isLString(name) ? name : null
  const clean = (value: unknown): string =>
    typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, PROFILE_LIMITS.maxNameChars) : ''
  const fa = clean(source?.fa)
  const en = clean(source?.en)
  const tr = clean(source?.tr)
  if (!fa && !en) return { ...fallback }
  return {
    fa: fa || en || fallback.fa,
    en: en || fa || fallback.en,
    ...(tr || fallback.tr ? { tr: tr || fallback.tr || '' } : {})
  }
}

/* ------------------------------------------------------------ capturing */

/** Pick the profile-owned keys out of a live settings object. */
export function captureProfileSettings(settings: Settings, appearance: boolean): ProfileSettings {
  const out: ProfileSettings = {}
  for (const key of PROFILE_SETTING_KEYS) {
    const value = settings[key]
    if (value !== undefined) {
      // Indexed assignment is the whole point here; the key list is the guard.
      ;(out as Record<string, unknown>)[key] = value
    }
  }
  if (appearance) {
    out.theme = settings.theme
    out.accent = settings.accent
  }
  return out
}

/** What applying this profile would write into the settings. */
export function profilePatch(profile: Profile): Partial<Settings> {
  const patch: Partial<Settings> = {}
  for (const key of PROFILE_SETTING_KEYS) {
    const value = profile.settings[key]
    if (value !== undefined) (patch as Record<string, unknown>)[key] = value
  }
  if (profile.appearance) {
    if (profile.settings.theme !== undefined) patch.theme = profile.settings.theme
    if (profile.settings.accent !== undefined) patch.accent = profile.settings.accent
  }
  return patch
}

/** Keys whose stored value differs from the live settings. */
export function profileChanges(current: Settings, profile: Profile): ProfileChangeKey[] {
  const patch = profilePatch(profile)
  const live = current as unknown as Record<string, unknown>
  const next = patch as unknown as Record<string, unknown>
  return (Object.keys(patch) as ProfileChangeKey[]).filter((key) => live[key] !== next[key])
}

/** Does applying this profile mean tearing down a live tunnel? */
export function profileNeedsReconnect(current: Settings, profile: Profile): boolean {
  return profileChanges(current, profile).some((key) => PROFILE_RECONNECT_KEYS.includes(key))
}

/* --------------------------------------------------------------- servers */

/**
 * Which servers a capture claims, given the vault's current contents:
 * `all` takes every id, `pinned` only the starred ones and `selected` just the
 * server that is about to be connected.
 */
export function scopeServerIds(
  scope: ProfileServerScope,
  all: readonly string[],
  pinned: readonly string[],
  selected: string | null
): string[] {
  if (scope === 'pinned') return all.filter((id) => pinned.includes(id))
  if (scope === 'selected') return selected && all.includes(selected) ? [selected] : []
  return [...all]
}

/**
 * Reconcile a profile's server list against the vault. Ids of servers that were
 * removed simply drop out; the remembered active server falls back to the first
 * surviving member so applying a profile never selects nothing.
 */
export function pruneServerIds(
  profile: Profile,
  available: readonly string[]
): { serverIds: string[]; activeServerId: string | null; missing: number } {
  const known = new Set(available)
  const serverIds = profile.serverIds.filter((id) => known.has(id))
  const missing = profile.serverIds.length - serverIds.length
  const activeServerId =
    profile.activeServerId && known.has(profile.activeServerId)
      ? profile.activeServerId
      : (serverIds[0] ?? null)
  return { serverIds, activeServerId, missing }
}

/* ---------------------------------------------------------- normalising */

const asNumber = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

const asString = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value.trim() !== '' ? value : fallback

/** A timestamp is either a positive finite number or nothing at all. */
const positiveOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null

const asStringArray = (value: unknown, limit: number): string[] => {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.trim() === '') continue
    if (!out.includes(entry)) out.push(entry)
    if (out.length >= limit) break
  }
  return out
}

/**
 * Tolerant parse of one profile. Unknown setting keys are dropped (a profile
 * written by a newer build must not smuggle a key this build does not validate),
 * and every surviving value is re-checked by the caller through
 * `normaliseSettings` when it is applied.
 */
export function normaliseProfile(input: unknown): Profile | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const id = asString(raw.id, '')
  if (!id) return null

  const settings: ProfileSettings = {}
  if (raw.settings && typeof raw.settings === 'object') {
    const source = raw.settings as Record<string, unknown>
    for (const key of SETTING_KEYS) {
      if (source[key] !== undefined) (settings as Record<string, unknown>)[key] = source[key]
    }
  }

  const appearance = raw.appearance !== false
  const createdAt = asNumber(raw.createdAt, Date.now())
  return {
    id,
    name: clampProfileName(raw.name),
    settings,
    serverIds: asStringArray(raw.serverIds, PROFILE_LIMITS.maxServerIds),
    activeServerId: typeof raw.activeServerId === 'string' && raw.activeServerId ? raw.activeServerId : null,
    // A profile that carries no appearance keys has nothing to apply there.
    appearance: appearance && (settings.theme !== undefined || settings.accent !== undefined),
    order: Math.max(0, Math.trunc(asNumber(raw.order, 0))),
    appliedAt: positiveOrNull(raw.appliedAt),
    createdAt,
    updatedAt: asNumber(raw.updatedAt, createdAt)
  }
}

/** Parse a stored list: drop junk, de-duplicate ids, cap the count. */
export function normaliseProfiles(input: unknown): Profile[] {
  if (!Array.isArray(input)) return []
  const out: Profile[] = []
  const seen = new Set<string>()
  for (const entry of input) {
    const profile = normaliseProfile(entry)
    if (!profile || seen.has(profile.id)) continue
    seen.add(profile.id)
    out.push(profile)
    if (out.length >= PROFILE_LIMITS.maxProfiles) break
  }
  return sortProfiles(out)
}

/**
 * The one order every surface reads: the tray submenu, the Settings card and
 * the Ctrl+Shift+1..9 shortcuts all follow it, so it must be stable — a rename
 * or an apply never reshuffles the list, only an explicit move does.
 *
 * Manual positions win; entries that were never reordered (`order === 0`) fall
 * back to capture time, and the id breaks the last ties deterministically.
 */
export function sortProfiles(profiles: Profile[]): Profile[] {
  return profiles.sort(
    (a, b) => (a.order || 0) - (b.order || 0) || a.createdAt - b.createdAt || a.id.localeCompare(b.id)
  )
}

/**
 * Add a freshly captured profile at the *end* of the list, and make the order
 * explicit once the user has arranged it by hand.
 *
 * A new profile starts at `order: 0` ("never reordered"), which in a list where
 * everything else is numbered would sort it above all of them — the newest
 * setup would silently steal Ctrl+Shift+1. So as soon as one explicit position
 * exists, the whole list is renumbered 1..N with the newcomer last.
 */
export function appendProfile(list: ProfileList, profile: Profile): ProfileList {
  const existing = sortProfiles([...list.profiles])
  const last = existing.reduce((highest, entry) => Math.max(highest, entry.order || 0), 0)
  const appended = [...existing, { ...profile, order: last > 0 ? last + 1 : 0 }]
  return {
    profiles: last > 0 ? sortProfiles(appended).map((entry, index) => ({ ...entry, order: index + 1 })) : appended,
    activeId: list.activeId
  }
}

/**
 * Move a profile up or down one slot and renumber the whole list, so the order
 * the user sees is the order that is stored. Returns `null` when the move would
 * leave the list (already first/last, or the id is unknown) — callers then
 * simply keep what they have.
 */
export function reorderProfileList(list: ProfileList, id: string, direction: -1 | 1): ProfileList | null {
  const profiles = sortProfiles([...list.profiles])
  const from = profiles.findIndex((profile) => profile.id === id)
  const to = from + direction
  if (from < 0 || to < 0 || to >= profiles.length) return null
  const moved = [...profiles]
  const [entry] = moved.splice(from, 1)
  moved.splice(to, 0, entry)
  return {
    profiles: moved.map((profile, index) => ({ ...profile, order: index + 1 })),
    activeId: list.activeId
  }
}

export function normaliseProfileList(input: unknown): ProfileList {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const profiles = normaliseProfiles(raw.profiles)
  const activeId = typeof raw.activeId === 'string' && profiles.some((p) => p.id === raw.activeId) ? raw.activeId : null
  return { profiles, activeId }
}
