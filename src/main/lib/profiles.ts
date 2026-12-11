/**
 * Profile persistence (non-secret).
 *
 * Profiles live in their own `profiles.json` next to `settings.json`: a
 * profile is a *snapshot* of settings plus vault server ids, and keeping it
 * apart means CRUD on profiles never rewrites — or races — the live settings
 * cache. Everything here is plain JSON; nothing identifying is stored, only
 * ids that already exist in the encrypted vault.
 */
import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { LString } from '../../shared/i18n'
import {
  PROFILE_LIMITS,
  appendProfile,
  captureProfileSettings,
  clampProfileName,
  newProfileId,
  normaliseProfileList,
  reorderProfileList,
  scopeServerIds,
  type Profile,
  type ProfileCapture,
  type ProfileList,
  type ProfileServerScope
} from '../../shared/profiles'
import { log } from './logger'
import { getSettings } from './settings'

const SCOPE = 'profiles'

let cache: ProfileList = { profiles: [], activeId: null }
let filePath = ''

function file(): string {
  if (!filePath) filePath = join(app.getPath('userData'), 'profiles.json')
  return filePath
}

function persist(): void {
  try {
    const target = file()
    mkdirSync(dirname(target), { recursive: true })
    const tmp = `${target}.tmp`
    writeFileSync(tmp, JSON.stringify(cache, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, target)
  } catch (err) {
    log.error(SCOPE, 'could not persist profiles', err)
  }
}

/** A hand-edited or newer file is normalised before anything reads it. */
export function loadProfiles(): ProfileList {
  try {
    if (existsSync(file())) {
      cache = normaliseProfileList(JSON.parse(readFileSync(file(), 'utf8')))
    } else {
      cache = { profiles: [], activeId: null }
      persist()
    }
  } catch (err) {
    log.warn(SCOPE, 'could not read profiles, starting empty', err)
    cache = { profiles: [], activeId: null }
  }
  return cache
}

export function getProfiles(): ProfileList {
  return cache
}

export function findProfile(id: string): Profile | null {
  return cache.profiles.find((profile) => profile.id === id) ?? null
}

export interface CaptureInput extends ProfileCapture {
  /** Every server id currently in the vault. */
  allIds: string[]
  pinned: string[]
  selectedServerId: string | null
}

/**
 * Snapshot the live settings into a new profile. Refuses (returns `null`) when
 * the list is already at the cap, so a runaway caller cannot grow the file.
 */
export function captureProfile(input: CaptureInput): Profile | null {
  if (cache.profiles.length >= PROFILE_LIMITS.maxProfiles) {
    log.warn(SCOPE, `profile cap reached (${PROFILE_LIMITS.maxProfiles})`)
    return null
  }
  const settings = getSettings()
  const scope: ProfileServerScope =
    input.serverScope === 'pinned' || input.serverScope === 'selected' ? input.serverScope : 'all'
  const serverIds = scopeServerIds(scope, input.allIds, input.pinned, input.selectedServerId)
  const now = Date.now()
  const profile: Profile = {
    id: newProfileId(now),
    name: clampProfileName(input.name),
    settings: captureProfileSettings(settings, input.appearance !== false),
    serverIds,
    activeServerId: input.selectedServerId,
    appearance: input.appearance !== false,
    order: 0,
    appliedAt: null,
    createdAt: now,
    updatedAt: now
  }
  // Append (never at the top of a hand-ordered list) and re-normalise rather
  // than trusting the result: the file may have been edited underneath us, and
  // the tray/shortcut order has to stay the sorted one.
  cache = normaliseProfileList({ ...appendProfile(cache, profile), activeId: profile.id })
  persist()
  log.info(SCOPE, `profile captured (${profile.id}, ${serverIds.length} servers)`)
  return profile
}

export function renameProfile(id: string, name: LString): Profile | null {
  const target = findProfile(id)
  if (!target) return null
  const next: Profile = { ...target, name: clampProfileName(name), updatedAt: Date.now() }
  cache = { ...cache, profiles: cache.profiles.map((profile) => (profile.id === id ? next : profile)) }
  persist()
  return next
}

export function removeProfile(id: string): boolean {
  const before = cache.profiles.length
  const profiles = cache.profiles.filter((profile) => profile.id !== id)
  if (profiles.length === before) return false
  // Dropping the active profile leaves the app unmanaged rather than silently
  // pointing at a snapshot that no longer exists.
  cache = { profiles, activeId: cache.activeId === id ? null : cache.activeId }
  persist()
  log.info(SCOPE, `profile removed (${id})`)
  return true
}

/**
 * Remember which profile is in charge, and when it took over. The timestamp is
 * what the profile's detail view shows as "last applied"; an unknown id leaves
 * the list untouched rather than pointing at nothing.
 */
export function markProfileApplied(id: string): ProfileList {
  const known = findProfile(id)
  if (!known) return cache
  const now = Date.now()
  cache = {
    profiles: cache.profiles.map((profile) => (profile.id === id ? { ...profile, appliedAt: now } : profile)),
    activeId: id
  }
  persist()
  return cache
}

/**
 * Move a profile one slot up or down. The list order is what the tray submenu
 * and Ctrl+Shift+1..9 read, so this is the user's way to decide which setup
 * sits behind which shortcut.
 */
export function moveProfile(id: string, direction: -1 | 1): ProfileList | null {
  const next = reorderProfileList(cache, id, direction)
  if (!next) return null
  cache = next
  persist()
  log.info(SCOPE, `profile ${id} moved ${direction < 0 ? 'up' : 'down'}`)
  return cache
}
