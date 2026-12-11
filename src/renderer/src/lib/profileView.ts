/**
 * Reading a profile back to a person.
 *
 * `@shared/profiles` owns *what* a profile changes; this module owns *how that
 * is said* — the localized label, the formatted value and the row-by-row diff
 * behind the detail view. It stays pure and takes the two translation helpers
 * as arguments, so the same code serves fa/en/tr and the smoke tests can drive
 * it with stubs instead of a React tree.
 */
import type { LString } from '@shared/i18n'
import type { Settings } from '@shared/bridge'
import { themeMeta } from '@shared/bridge'
import type { Profile, ProfileChangeKey } from '@shared/profiles'
import {
  PROFILE_APPEARANCE_KEYS,
  PROFILE_RECONNECT_KEYS,
  PROFILE_SETTING_KEYS,
  profileChanges,
  profileNeedsReconnect
} from '@shared/profiles'
import type { MsgKey } from './i18n'
import { PROFILE_CHANGE_LABEL, ROUTE_MODE_KEY } from './labels'
import { faPlain } from './format'

/** Accent names. The picker only shows a swatch; a diff has to say the colour. */
export const ACCENT_LABEL: Record<string, MsgKey> = {
  cyan: 'accentCyan',
  violet: 'accentViolet',
  emerald: 'accentEmerald',
  amber: 'accentAmber',
  rose: 'accentRose'
}

/**
 * Labels for a *value* list. The confirmation copy can call both mux keys
 * "Mux" — it only has to name what changed — but a list of stored values has to
 * tell the switch from the stream count.
 */
export const PROFILE_FIELD_LABEL: Record<ProfileChangeKey, MsgKey> = {
  ...PROFILE_CHANGE_LABEL,
  muxConcurrency: 'muxConcurrencyLabel'
}

/** Every key a profile may carry, in the order the detail view lists them. */
export const PROFILE_FIELD_ORDER: readonly ProfileChangeKey[] = [
  ...PROFILE_SETTING_KEYS,
  ...PROFILE_APPEARANCE_KEYS
]

/** The translation helpers a caller already has from `useI18n()`. */
export interface ProfileFormat {
  t: (key: MsgKey) => string
  pick: (value: LString) => string
}

/** True/false switches, which read as «روشن/خاموش» rather than as a value. */
const FLAG_KEYS: readonly ProfileChangeKey[] = [
  'applySystemProxy',
  'blockAds',
  'muxEnabled',
  'allowInsecure',
  'autoFailover'
]

export function isFlagKey(key: ProfileChangeKey): boolean {
  return FLAG_KEYS.includes(key)
}

/** One stored setting value, the way the Settings page itself would say it. */
export function formatProfileValue(key: ProfileChangeKey, value: unknown, format: ProfileFormat): string {
  if (value === undefined || value === null || value === '') return format.t('valueUnset')
  if (isFlagKey(key)) return format.t(value ? 'valueOn' : 'valueOff')
  if (key === 'connectionMode') return format.t(value === 'tun' ? 'connectionModeTun' : 'connectionModeProxy')
  if (key === 'routeMode') {
    const mapped = ROUTE_MODE_KEY[String(value) as keyof typeof ROUTE_MODE_KEY]
    return mapped ? format.t(mapped) : String(value)
  }
  if (key === 'theme') return format.pick(themeMeta(String(value)).label)
  if (key === 'accent') {
    const mapped = ACCENT_LABEL[String(value)]
    return mapped ? format.t(mapped) : String(value)
  }
  // Ports and counts follow the numeral locale but stay ungrouped: a stored
  // value is something the user may copy back into a field. Everything else is
  // text the user typed, or a URL, and must be shown exactly as stored.
  if (typeof value === 'number') return faPlain(value)
  return String(value)
}

export interface ProfileDiffRow {
  key: ProfileChangeKey
  label: MsgKey
  from: string
  to: string
  /** True when this row on its own would rebuild a live tunnel. */
  rebuild: boolean
}

/** What applying this profile would change, row by row, already localized. */
export function profileDiff(current: Settings, profile: Profile, format: ProfileFormat): ProfileDiffRow[] {
  const live = current as unknown as Record<string, unknown>
  const stored = profile.settings as unknown as Record<string, unknown>
  return profileChanges(current, profile).map((key) => ({
    key,
    label: PROFILE_FIELD_LABEL[key],
    from: formatProfileValue(key, live[key], format),
    to: formatProfileValue(key, stored[key], format),
    rebuild: PROFILE_RECONNECT_KEYS.includes(key)
  }))
}

/** Everything a list row or a chip wants to know, in one pass over the patch. */
export interface ProfileSummary {
  changes: number
  /** Applying now would tear the live tunnel down and rebuild it. */
  rebuild: boolean
  identical: boolean
  servers: number
}

export function profileSummary(current: Settings, profile: Profile): ProfileSummary {
  const changes = profileChanges(current, profile)
  return {
    changes: changes.length,
    rebuild: profileNeedsReconnect(current, profile),
    identical: changes.length === 0,
    servers: profile.serverIds.length
  }
}

/**
 * The captured servers, resolved against the vault the store already holds.
 * Ids that no longer exist are reported rather than hidden: applying the
 * profile drops them, and the user should see that before, not after.
 */
export interface ProfileServerRow {
  id: string
  name: string
  missing: boolean
}

export function profileServers(profile: Profile, servers: readonly { id: string; name: string }[]): ProfileServerRow[] {
  return profile.serverIds.map((id) => {
    const found = servers.find((server) => server.id === id)
    return { id, name: found ? found.name : '', missing: !found }
  })
}
