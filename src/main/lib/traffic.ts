/**
 * The session traffic sampler.
 *
 * Started when a tunnel comes up, stopped when it goes down. Every two
 * seconds it asks the core for its own counters (exact, in both proxy and TUN
 * mode, because every inbound we create is tagged and counted) and, when the
 * core API cannot be reached, falls back to the machine's interface counters
 * — a number the UI always labels an estimate, since it measures everything
 * the computer sent rather than only what rode the tunnel.
 *
 * The reading is pushed into app state so Home can show «data used in this
 * session» live, and the final totals go to the stats recorder, which stores
 * them with the session inside the encrypted vault.
 *
 * Clearing the statistics mid-session must not resurrect deleted history, so
 * `resetTraffic()` re-baselines: the interface baseline is retaken and the
 * core counters (which are cumulative since the core started) get an offset
 * subtracted from every later reading.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { log } from './logger'
import { patchState } from '../state'
import { queryCoreTraffic } from './xrayStats'
import {
  bytesPerSecond,
  countersDelta,
  parseNetAdapterStatisticsCsv,
  parseNetstatIb,
  parseProcNetDev,
  type IfaceCounters,
  type TrafficSample,
  type TrafficTotals
} from '../../shared/traffic'

const SCOPE = 'traffic'
const POLL_MS = 2000

export interface TrafficSessionOptions {
  /** Xray API port; null/0 switches the exact source off. */
  apiPort: number | null
  /** Inbound tags whose counters make up the session total. */
  inboundTags: string[]
  mode: 'proxy' | 'tun'
}

interface Session extends TrafficSessionOptions {
  startedAt: number
  timer: NodeJS.Timeout | null
  /** Raw totals as the current source reports them. */
  raw: TrafficTotals
  /**
   * Subtracted from the core's counters, which are cumulative since the core
   * started: a stats clear moves this up to the last reading so the visible
   * numbers restart from zero. The interface fallback needs no offset — its
   * baseline is simply retaken (see `epoch`).
   */
  coreOffset: TrafficTotals
  /** Bumped on every re-baseline so a stale async scan cannot install itself. */
  epoch: number
  /** What was shown last poll, for the rate maths. */
  shown: TrafficTotals
  shownAt: number
  upRate: number
  downRate: number
  source: TrafficSample['source']
  /** Interface reading the fallback source measures against. */
  baseline: IfaceCounters[] | null
  /** Once the core has answered, stop paying for interface scans. */
  coreWorks: boolean
}

let session: Session | null = null

export function beginTraffic(options: TrafficSessionOptions): void {
  stopTraffic()
  const now = Date.now()
  session = {
    ...options,
    startedAt: now,
    timer: null,
    raw: { upBytes: 0, downBytes: 0 },
    coreOffset: { upBytes: 0, downBytes: 0 },
    epoch: 0,
    shown: { upBytes: 0, downBytes: 0 },
    shownAt: now,
    upRate: 0,
    downRate: 0,
    source: null,
    baseline: null,
    coreWorks: false
  }
  const started = session
  void readInterfaceCounters().then((counters) => {
    // The session may already be over (or re-baselined) by the time the scan
    // lands; a stale baseline would silently swallow the bytes since then.
    if (session === started && started.epoch === 0 && started.baseline === null) started.baseline = counters
  })
  patchState({ sessionTraffic: currentTraffic() })
  session.timer = setInterval(() => void sampleOnce(), POLL_MS)
  log.info(
    SCOPE,
    `session traffic sampler started (mode=${options.mode}, api=${options.apiPort ?? 'off'}, tags=${options.inboundTags.join(',')})`
  )
}

/** Stop sampling and return the final reading (null when none was open). */
export function stopTraffic(): TrafficSample | null {
  const current = session
  session = null
  if (!current) return null
  if (current.timer) clearInterval(current.timer)
  patchState({ sessionTraffic: null })
  log.info(SCOPE, `session traffic: ${current.shown.upBytes} up / ${current.shown.downBytes} down (${current.source ?? 'unmeasured'})`)
  return readingOf(current)
}

/** The live reading, or null when no session is being measured. */
export function currentTraffic(): TrafficSample | null {
  return session ? readingOf(session) : null
}

/** Totals only, shaped for the stats recorder. Null when not measuring. */
export function currentTotals(): (TrafficTotals & { source: TrafficSample['source'] }) | null {
  if (!session) return null
  return { ...session.shown, source: session.source }
}

/** Re-baseline after a statistics clear: the visible numbers start from zero. */
export function resetTraffic(): void {
  const active = session
  if (!active) return
  active.epoch += 1
  const epoch = active.epoch
  if (active.source === 'core') {
    // The core counts cumulatively, so freeze the counters at this reading.
    active.coreOffset = { ...active.raw }
  } else {
    // The interface fallback measures against a baseline: take a fresh one.
    active.baseline = null
    void readInterfaceCounters().then((counters) => {
      if (session === active && active.epoch === epoch && active.baseline === null) active.baseline = counters
    })
  }
  active.shown = { upBytes: 0, downBytes: 0 }
  active.shownAt = Date.now()
  active.upRate = 0
  active.downRate = 0
  patchState({ sessionTraffic: readingOf(active) })
  log.info(SCOPE, 'session traffic re-baselined after a statistics clear')
}

function readingOf(s: Session): TrafficSample {
  return {
    upBytes: s.shown.upBytes,
    downBytes: s.shown.downBytes,
    source: s.source,
    estimate: s.source === 'iface',
    upRate: s.upRate,
    downRate: s.downRate,
    at: s.shownAt
  }
}

/** Shown totals = the core's cumulative counters minus what a clear froze. */
function minusOffset(raw: TrafficTotals, offset: TrafficTotals): TrafficTotals {
  return {
    upBytes: Math.max(0, raw.upBytes - offset.upBytes),
    downBytes: Math.max(0, raw.downBytes - offset.downBytes)
  }
}

/** One poll: core counters first, interface counters as the fallback. */
export async function sampleOnce(): Promise<void> {
  const active = session
  if (!active) return
  const epoch = active.epoch
  const previousShown = { ...active.shown }
  const previousAt = active.shownAt

  let raw: TrafficTotals | null = null
  let source: TrafficSample['source'] = null

  if (active.apiPort && active.apiPort > 0) {
    raw = await queryCoreTraffic(active.apiPort, active.inboundTags)
    if (raw) {
      source = 'core'
      active.coreWorks = true
    }
  }

  // The fallback only runs while the core has never answered: once exact
  // numbers exist, machine-wide counters would only make them worse.
  if (!raw && !active.coreWorks) {
    const counters = await readInterfaceCounters()
    if (counters) {
      if (!active.baseline) {
        // A stats clear while this scan was in flight must not be handed a
        // pre-reset baseline, or the numbers would restart a hair above zero.
        if (active.epoch === epoch) active.baseline = counters
      } else {
        raw = countersDelta(active.baseline, counters)
        source = 'iface'
      }
    }
  }

  if (session !== active) return // stopped or reset while the probe was in flight
  if (!raw || !source) return

  const now = Date.now()
  const elapsed = Math.max(1, now - previousAt)
  active.raw = raw
  active.source = source
  // Only the core's counters are cumulative, so only they need the offset a
  // stats clear installed; an interface reading is already a delta.
  active.shown = source === 'core' ? minusOffset(raw, active.coreOffset) : raw
  active.shownAt = now
  active.upRate = bytesPerSecond(active.shown.upBytes - previousShown.upBytes, elapsed)
  active.downRate = bytesPerSecond(active.shown.downBytes - previousShown.downBytes, elapsed)
  patchState({ sessionTraffic: readingOf(active) })
}

/** Interface counters of this machine, per platform. Null = unavailable. */
export async function readInterfaceCounters(): Promise<IfaceCounters[] | null> {
  try {
    if (process.platform === 'linux') {
      const parsed = parseProcNetDev(await readFile('/proc/net/dev', 'utf8'))
      return parsed.length > 0 ? parsed : null
    }
    if (process.platform === 'darwin') {
      const out = await run('netstat', ['-ib'], 4000)
      const parsed = out ? parseNetstatIb(out) : []
      return parsed.length > 0 ? parsed : null
    }
    if (process.platform === 'win32') {
      const out = await run(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-NetAdapterStatistics | Select-Object Name,ReceivedBytes,SentBytes | ConvertTo-Csv -NoTypeInformation'
        ],
        8000
      )
      const parsed = out ? parseNetAdapterStatisticsCsv(out) : []
      return parsed.length > 0 ? parsed : null
    }
  } catch (err) {
    log.warn(SCOPE, 'interface counters unavailable', err)
  }
  return null
}

function run(command: string, args: string[], timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      resolve(error ? null : typeof stdout === 'string' ? stdout : '')
    })
  })
}
