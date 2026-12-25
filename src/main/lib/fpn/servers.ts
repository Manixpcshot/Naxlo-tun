/**
 * The Mozilla VPN server fleet, as published through Remote Settings.
 *
 * Every egress is a Fastly anycast address, so the list is a *label* service as much as a
 * routing one: connecting to "Frankfurt" and "Tokyo" performs the same TLS handshake, and
 * only the CONNECT that follows actually places the traffic. That is why the speed test
 * measures round-trips through an established tunnel rather than handshakes.
 *
 * Each country may carry a `filter_expression` gating it on the client's Firefox version
 * or the user's country. Expressions we cannot evaluate are treated as non-matching:
 * dropping a location is harmless, while using one Mozilla disabled for this client is not.
 */

import {
  RECOMMENDED_CODE,
  SERVERLIST_URL,
  FIREFOX_VERSIONS_URL,
  connectCandidates,
  evaluateFilterExpression,
  locationsOf,
  pickFirefoxVersion,
  type ConnectCandidate,
  type FilterEnv,
  type FpnCountry
} from '../../../shared/fpn'
import { jsonRequest, firefoxVersionAgeMs, setFirefoxVersion, currentFirefoxVersion } from './http'
import { log } from '../logger'

/** How often the fleet and the impersonated Firefox version are refreshed. */
export const SERVERLIST_TTL_MS = 12 * 60 * 60 * 1000

interface Cache {
  countries: FpnCountry[]
  candidates: ConnectCandidate[]
  fetchedAtMs: number
  /** Countries dropped by their filter expression, with the reason — for the log. */
  dropped: { code: string; reason: string }[]
}

let cache: Cache | null = null
let inflight: Promise<Cache> | null = null

/** The cached fleet, or null when nothing has been fetched yet. */
export function cachedServerList(): Cache | null {
  return cache
}

/** Candidates from the cache; empty until a fetch has succeeded. */
export function cachedCandidates(): ConnectCandidate[] {
  return cache?.candidates ?? []
}

/**
 * Returns the fleet, fetching it when the cache is stale or empty.
 *
 * A failed refresh keeps serving the previous list: an unreachable Remote Settings must
 * not disconnect a working tunnel. Only a cold cache with a failing fetch returns null.
 */
export async function getServerList(options: { force?: boolean; userCountry?: string } = {}): Promise<Cache | null> {
  const fresh = cache && !options.force && Date.now() - cache.fetchedAtMs < SERVERLIST_TTL_MS
  if (fresh) return cache
  if (inflight) return inflight.catch(() => cache)

  const task = (async (): Promise<Cache> => {
    await refreshFirefoxVersion()
    const countries = await fetchCountries()
    const env: FilterEnv = { version: currentFirefoxVersion(), country: options.userCountry ?? '' }
    const kept: FpnCountry[] = []
    const dropped: { code: string; reason: string }[] = []
    for (const country of countries) {
      const verdict = evaluateFilterExpression(country.filter_expression, env)
      if (verdict.ok) kept.push(country)
      else dropped.push({ code: country.code ?? '?', reason: verdict.reason || 'filter does not match this client' })
    }
    const next: Cache = {
      countries: kept,
      candidates: connectCandidates(kept),
      fetchedAtMs: Date.now(),
      dropped
    }
    cache = next
    if (dropped.length > 0) {
      log.info('fpn', `server list: ${dropped.length} location(s) filtered out (${dropped[0].code}: ${dropped[0].reason})`)
    }
    log.info('fpn', `server list: ${next.candidates.length} CONNECT endpoints in ${locationsOf(next.candidates).length} locations`)
    return next
  })()

  inflight = task
  try {
    return await task
  } catch (error) {
    if (cache) {
      log.info('fpn', `server list refresh failed; keeping the cached fleet (${describe(error)})`)
      return cache
    }
    log.error('fpn', `server list unavailable: ${describe(error)}`)
    return null
  } finally {
    inflight = null
  }
}

/** Fetches and normalises the Remote Settings records. */
async function fetchCountries(): Promise<FpnCountry[]> {
  const response = await jsonRequest(SERVERLIST_URL, { timeoutMs: 20_000 })
  if (!response.ok) throw new Error(`Remote Settings returned ${response.status}`)
  const records = response.json.data
  if (!Array.isArray(records)) throw new Error('Remote Settings answer carried no records')
  const countries: FpnCountry[] = []
  for (const record of records) {
    if (!record || typeof record !== 'object') continue
    countries.push(record as FpnCountry)
  }
  if (countries.length === 0) throw new Error('Remote Settings returned an empty collection')
  return countries
}

/** Adopts the newest Firefox version Mozilla publishes, at most every 12 hours. */
export async function refreshFirefoxVersion(): Promise<string> {
  if (firefoxVersionAgeMs() < SERVERLIST_TTL_MS) return currentFirefoxVersion()
  try {
    const response = await jsonRequest(FIREFOX_VERSIONS_URL, { timeoutMs: 10_000 })
    if (response.ok) {
      const version = pickFirefoxVersion(response.json)
      if (version && setFirefoxVersion(version)) {
        log.info('fpn', `impersonating Firefox ${version}`)
      }
    }
  } catch (error) {
    // A stale-but-plausible version is fine; the fallback is a known-good major.
    log.info('fpn', `could not refresh the Firefox version (${describe(error)})`)
  }
  return currentFirefoxVersion()
}

/** The locations the picker shows, in Mozilla's own order. */
export function availableLocations(candidates: ConnectCandidate[] = cachedCandidates()): {
  code: string
  name: string
  recommended: boolean
}[] {
  return locationsOf(candidates)
}

/** Whether the fleet contains the pseudo-country that needs no explicit choice. */
export function hasRecommended(candidates: ConnectCandidate[] = cachedCandidates()): boolean {
  return candidates.some((c) => c.countryCode === RECOMMENDED_CODE)
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
