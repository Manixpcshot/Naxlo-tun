/**
 * Choosing an exit, and moving on when one stops working.
 *
 * All of Mozilla's egresses sit on Fastly anycast, so a location is a *label*: several
 * servers answer for it and they are not equally healthy. When one keeps failing, the
 * right response is not to give up on the location the user picked — it is to try the next
 * server that carries the same label, and remember which one worked.
 *
 * The policy mirrors what a browser-based client has to do anyway: three consecutive
 * failures (or four inside five minutes) put a server aside for fifteen minutes.
 */

import type { ConnectCandidate } from '../../../shared/fpn'
import { candidatesFor } from '../../../shared/fpn'

/** Consecutive failures before a server is avoided. */
export const FAILURE_STREAK = 3
/** Failures inside this window also trigger avoidance, even if not consecutive. */
export const FAILURE_WINDOW_MS = 5 * 60_000
export const FAILURE_WINDOW_LIMIT = 4
/** How long an avoided server stays out of rotation. */
export const AVOID_MS = 15 * 60_000

interface Health {
  /** Consecutive failures; reset by any success. */
  streak: number
  /** Timestamps of recent failures, oldest first. */
  recent: number[]
  /** Epoch ms until which this server is skipped. */
  avoidUntilMs: number
  lastReason: string | null
}

/** A persisted choice, so a restart does not re-shuffle the user's exit. */
export interface SelectionState {
  /** `host:port` of the server that last worked. */
  address: string
  countryCode: string
  cityName: string
  savedAtMs: number
}

/**
 * Picks CONNECT endpoints from the current fleet.
 *
 * The engine owns the fleet; this owns only "which of them, now".
 */
export class ExitSelector {
  private health = new Map<string, Health>()
  private persisted: SelectionState | null = null
  private candidates: ConnectCandidate[] = []

  constructor(private readonly countrySetting: () => string) {}

  /** Adopts a freshly fetched fleet, keeping health for servers that survived. */
  setCandidates(candidates: ConnectCandidate[]): void {
    const alive = new Set(candidates.map(key))
    for (const address of [...this.health.keys()]) {
      if (!alive.has(address)) this.health.delete(address)
    }
    this.candidates = candidates
  }

  /** Restores a choice loaded from disk. */
  restore(state: SelectionState | null): void {
    this.persisted = state
  }

  /** The choice to persist, or null when nothing has worked yet. */
  snapshot(): SelectionState | null {
    return this.persisted
  }

  /**
   * The endpoint to use right now.
   *
   * Priority: the persisted server if it still exists and matches the configured
   * location, else the first healthy server of that location, else the recommended
   * anycast endpoint. Avoided servers are skipped while the location has another one —
   * when every server of a location is avoided, the least-recently-avoided is used rather
   * than failing outright.
   */
  pick(nowMs = Date.now()): ConnectCandidate | null {
    if (this.candidates.length === 0) return null
    const wanted = this.countrySetting()
    const pool = this.poolFor(wanted)
    if (pool.length === 0) return null

    if (this.persisted) {
      const saved = pool.find((c) => key(c) === this.persisted?.address)
      if (saved && !this.isAvoided(saved, nowMs)) return saved
      if (saved && pool.every((c) => this.isAvoided(c, nowMs))) return saved
    }

    const healthy = pool.filter((c) => !this.isAvoided(c, nowMs))
    if (healthy.length > 0) return healthy[0]
    // Everything is avoided: fall back to whichever recovers first.
    return [...pool].sort((a, b) => this.avoidUntil(a, nowMs) - this.avoidUntil(b, nowMs))[0] ?? null
  }

  /** All candidates matching the configured location (or the recommended ones). */
  private poolFor(wanted: string): ConnectCandidate[] {
    const specific = candidatesFor(this.candidates, wanted)
    if (specific.length > 0) return specific
    const recommended = this.candidates.filter((c) => c.recommended)
    return recommended.length > 0 ? recommended : this.candidates
  }

  /** Records a failed CONNECT and decides whether to sideline the server. */
  noteFailure(candidate: ConnectCandidate, reason: string, nowMs = Date.now()): boolean {
    const address = key(candidate)
    const entry = this.health.get(address) ?? { streak: 0, recent: [], avoidUntilMs: 0, lastReason: null }
    entry.streak += 1
    entry.recent = [...entry.recent.filter((at) => nowMs - at < FAILURE_WINDOW_MS), nowMs]
    entry.lastReason = reason

    let avoided = false
    if (entry.streak >= FAILURE_STREAK || entry.recent.length >= FAILURE_WINDOW_LIMIT) {
      entry.avoidUntilMs = nowMs + AVOID_MS
      entry.streak = 0
      entry.recent = []
      avoided = true
      // The location keeps working through another server, so move the choice along.
      this.forgetIf(candidate)
    }
    this.health.set(address, entry)
    return avoided
  }

  /** Records a successful CONNECT and remembers this server as the good one. */
  noteSuccess(candidate: ConnectCandidate, nowMs = Date.now()): void {
    const address = key(candidate)
    const entry = this.health.get(address)
    if (entry) {
      entry.streak = 0
      entry.recent = []
      entry.avoidUntilMs = 0
      entry.lastReason = null
    } else {
      this.health.set(address, { streak: 0, recent: [], avoidUntilMs: 0, lastReason: null })
    }
    if (!this.persisted || this.persisted.address !== address) {
      this.persisted = {
        address,
        countryCode: candidate.countryCode,
        cityName: candidate.cityName,
        savedAtMs: nowMs
      }
    }
  }

  /** Forces a specific endpoint (used by the speed test's winner). */
  force(candidate: ConnectCandidate, nowMs = Date.now()): void {
    this.health.delete(key(candidate))
    this.persisted = {
      address: key(candidate),
      countryCode: candidate.countryCode,
      cityName: candidate.cityName,
      savedAtMs: nowMs
    }
  }

  /** Drops a persisted choice that points at a now-unhealthy server. */
  private forgetIf(candidate: ConnectCandidate): void {
    if (this.persisted?.address === key(candidate)) this.persisted = null
  }

  private isAvoided(candidate: ConnectCandidate, nowMs: number): boolean {
    const entry = this.health.get(key(candidate))
    return !!entry && entry.avoidUntilMs > nowMs
  }

  private avoidUntil(candidate: ConnectCandidate, _nowMs: number): number {
    return this.health.get(key(candidate))?.avoidUntilMs ?? 0
  }

  /** Currently avoided endpoints, for the diagnostics panel. */
  avoided(nowMs = Date.now()): { address: string; untilMs: number; reason: string | null }[] {
    const out: { address: string; untilMs: number; reason: string | null }[] = []
    for (const [address, entry] of this.health) {
      if (entry.avoidUntilMs > nowMs) out.push({ address, untilMs: entry.avoidUntilMs, reason: entry.lastReason })
    }
    return out
  }

  /** Health summary for the log. */
  describe(): string {
    const total = this.candidates.length
    const bad = this.avoided().length
    return `${total - bad}/${total} endpoints healthy`
  }
}

function key(candidate: ConnectCandidate): string {
  return `${candidate.host}:${candidate.port}`
}
