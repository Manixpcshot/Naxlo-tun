/**
 * Usage statistics recorder.
 *
 * Sessions are written into the encrypted vault (`stats.sessions`, capped).
 * An open session is stored with `endedAt: 0` the moment it starts, so even
 * a hard crash keeps the record; stale open sessions are closed at startup
 * with `endedAt = startedAt` (zero duration, reason `stale`).
 *
 * Privacy: only the server *name* (already shown in the UI) plus timestamps
 * are stored — never addresses or credentials.
 */
import { log } from './logger'
import { getVault, updateVault } from './secretStore'
import { trimSpeedSamples } from '../../shared/stats'
import type { SessionStat, StatsPayload } from '../../shared/types'
import type { TrafficSource, TrafficTotals } from '../../shared/traffic'

/** What the traffic sampler hands over for one session. */
export interface SessionTraffic extends TrafficTotals {
  source?: TrafficSource | null
}

/** Keep a session's volume non-negative and integral, and remember its source. */
function applyTraffic(session: SessionStat, traffic: SessionTraffic): void {
  session.upBytes = Math.max(0, Math.round(Number.isFinite(traffic.upBytes) ? traffic.upBytes : 0))
  session.downBytes = Math.max(0, Math.round(Number.isFinite(traffic.downBytes) ? traffic.downBytes : 0))
  session.trafficSource = traffic.source ?? session.trafficSource ?? null
}

const SCOPE = 'stats'
const SESSION_CAP = 400

let active: SessionStat | null = null

/**
 * Close sessions left open by a previous crash/kill. Call after loadVault().
 * An open session heartbeats its `endedAt` while connected, so a crashed
 * session keeps its time up to the last heartbeat (≤ one probe interval).
 */
export function recoverStats(): void {
  const stats = getVault().stats
  let touched = false
  for (const s of stats.sessions) {
    if (s.reason === '') {
      if (!(s.endedAt > s.startedAt)) s.endedAt = s.startedAt
      s.reason = 'stale'
      touched = true
    }
  }
  if (touched) {
    updateVault({ stats: { ...stats } })
    log.info(SCOPE, 'closed stale sessions from a previous run')
  }
}

export function beginSession(serverId: string, serverName: string, mode: 'proxy' | 'tun'): void {
  const startedAt = Date.now()
  active = {
    serverId,
    serverName,
    country: null,
    mode,
    startedAt,
    endedAt: 0,
    reason: '',
    upBytes: 0,
    downBytes: 0,
    trafficSource: null
  }
  pushSession({ ...active })
}

export function endSession(reason: string, traffic?: SessionTraffic | null): void {
  const session = active
  active = null
  if (!session) return
  if (traffic) applyTraffic(session, traffic)
  const endedAt = Date.now()
  const stats = getVault().stats
  const stored = stats.sessions.find(
    (s) => s.startedAt === session.startedAt && s.serverId === session.serverId && s.reason === ''
  )
  if (stored) {
    stored.endedAt = endedAt
    stored.reason = reason
    stored.upBytes = session.upBytes
    stored.downBytes = session.downBytes
    stored.trafficSource = session.trafficSource ?? null
  } else {
    // The open record is gone (stats cleared mid-session, or a cap eviction):
    // append to the snapshot this function is about to write. Delegating to the
    // push helper stored the session in a *new* vault object, and the single
    // write below then overwrote it with this stale snapshot — losing the
    // record that had just been saved.
    stats.sessions.push({ ...session, endedAt, reason })
  }
  updateVault({ stats: { ...stats, sessions: capSessions(stats.sessions) } })
}

/**
 * Heartbeat: stamp the open session's `endedAt` with the current time so a
 * crash keeps the session duration up to the last beat, and carry the traffic
 * sampler's latest totals so a crash keeps its volume too. Called from the
 * latency probe interval while connected.
 */
export function touchActiveSession(traffic?: SessionTraffic | null): void {
  const session = active
  if (!session) return
  if (traffic) applyTraffic(session, traffic)
  const stats = getVault().stats
  const stored = stats.sessions.find(
    (s) => s.startedAt === session.startedAt && s.serverId === session.serverId && s.reason === ''
  )
  if (stored) {
    stored.endedAt = Date.now()
    stored.upBytes = session.upBytes
    stored.downBytes = session.downBytes
    stored.trafficSource = session.trafficSource ?? null
    updateVault({ stats: { ...stats } })
  }
}

/** Flush an open session on app exit so its time and volume are not lost. */
export function endSessionIfActive(reason: string, traffic?: SessionTraffic | null): void {
  if (active) endSession(reason, traffic)
}

export function recordSpeed(mbps: number, ms: number): void {
  const stats = getVault().stats
  updateVault({
    stats: { ...stats, speed: trimSpeedSamples([...stats.speed, { at: Date.now(), mbps, ms }]) }
  })
}

export function getStats(): StatsPayload {
  return getVault().stats
}

export function clearStats(): StatsPayload {
  const empty: StatsPayload = { sessions: [], speed: [] }
  updateVault({ stats: empty })
  // A session that is open right now would otherwise be written back on
  // disconnect with a duration that includes time from before the clear, so
  // restart its clock instead of resurrecting deleted history.
  if (active) {
    active = { ...active, startedAt: Date.now(), endedAt: 0, upBytes: 0, downBytes: 0, trafficSource: null }
  }
  log.info(SCOPE, 'usage statistics cleared')
  return empty
}

function pushSession(session: SessionStat): void {
  const stats = getVault().stats
  updateVault({ stats: { ...stats, sessions: capSessions([...stats.sessions, session]) } })
}

function capSessions(sessions: SessionStat[]): SessionStat[] {
  return sessions.length > SESSION_CAP ? sessions.slice(-SESSION_CAP) : sessions
}
