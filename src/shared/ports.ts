/**
 * Local port conflicts — the pure half.
 *
 * When Xray cannot have its SOCKS or HTTP port, the app used to stop at a
 * sentence («port 10808 is already used by another application»). This module
 * backs the actionable version: find out *who* holds the port, then ask the
 * user what to do — close that process, move Naxlo to a free port, or leave
 * it alone and fix it by hand.
 *
 * The OS-specific commands live in `src/main/lib/ports.ts`; every parser for
 * their output lives here so the smoke tests can pin the formats without a
 * second machine. Nothing here runs a process or kills anything.
 */
import { PORT_MAX, PORT_MIN, clampPort } from './settings'

/** A process holding (or answering on) a local port. */
export interface PortHolder {
  pid: number
  /** Executable name when the OS told us, else ''. */
  name: string
  /** Full command line when available — shown in the confirmation dialog. */
  command?: string
  /** 'tcp' | 'tcp6' | 'udp' … as reported. */
  protocol?: string
}

/** What we found out about one port. */
export interface PortProbe {
  port: number
  /**
   * `free`     — Naxlo can bind it.
   * `bound`    — something owns it and refuses our bind.
   * `answering`— something accepts connections on it (may be the same thing).
   */
  state: 'free' | 'bound' | 'answering'
  holders: PortHolder[]
}

/** One process the port-freeing action closed (or could not). */
export interface PortKillResult {
  pid: number
  name: string
}

/** What the destructive action did, so the UI can report it honestly. */
export interface PortFreeReport {
  killed: PortKillResult[]
  failed: PortKillResult[]
  /** Refused by the safety guard: ourselves, the running core, pid ≤ 1. */
  refused: PortKillResult[]
}

/** The actionable error the renderer turns into a question. */
export interface PortIssue {
  port: number
  kind: 'socks' | 'http'
  holders: PortHolder[]
  at: number
}

/* --------------------------------------------------------- Windows output */

/**
 * `netstat -ano -p TCP` (and `-p UDP`):
 * `  TCP    127.0.0.1:10808    0.0.0.0:0    LISTENING    4321`.
 * Both the dotted-quad and the `[::]` forms are matched; a row whose local
 * port differs is ignored, and PID 0 (the idle/system row) is dropped.
 */
export function parseNetstatAno(text: string, port: number): PortHolder[] {
  const out: PortHolder[] = []
  const seen = new Set<number>()
  for (const line of text.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 4) continue
    const protocol = fields[0].toUpperCase()
    if (!protocol.startsWith('TCP') && !protocol.startsWith('UDP')) continue
    const local = fields[1]
    const colon = local.lastIndexOf(':')
    if (colon < 0) continue
    if (Number(local.slice(colon + 1)) !== port) continue
    const pid = Number(fields[fields.length - 1])
    if (!Number.isInteger(pid) || pid <= 0 || seen.has(pid)) continue
    seen.add(pid)
    out.push({ pid, name: '', protocol: protocol.toLowerCase() })
  }
  return out
}

/**
 * `tasklist /FO CSV /NH` → `"xray.exe","4321","Console","1","12,345 K"`.
 * Returns pid → executable name so `parseNetstatAno` rows can be labelled.
 */
export function parseTasklistCsv(text: string): Map<number, string> {
  const names = new Map<number, string>()
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const cells = line.split('","').map((cell) => cell.replace(/^"|"$/g, '').trim())
    if (cells.length < 2 || !cells[0]) continue
    const pid = Number(cells[1])
    if (!Number.isInteger(pid) || pid <= 0) continue
    names.set(pid, cells[0])
  }
  return names
}

/* ------------------------------------------------------ POSIX lsof output */

/**
 * `lsof -Fpcn -i :PORT` field output: records start with `p<pid>`, then
 * `c<command>`, then one `n<name>` per address.
 *
 *   p4321
 *   cxray
 *   n127.0.0.1:10808
 *
 * Unparseable records are skipped; a record without a command still yields a
 * pid, because the pid is what the confirmation dialog acts on.
 */
export function parseLsofFields(text: string): PortHolder[] {
  const byPid = new Map<number, PortHolder>()
  let current: PortHolder | null = null
  for (const raw of text.split('\n')) {
    if (raw.length === 0) continue
    const key = raw[0]
    const value = raw.slice(1)
    if (key === 'p') {
      const pid = Number(value)
      if (!Number.isInteger(pid) || pid <= 0) {
        current = null
        continue
      }
      current = byPid.get(pid) ?? { pid, name: '' }
      byPid.set(pid, current)
      continue
    }
    if (!current) continue
    if (key === 'c') current.name = value
    else if (key === 'n' && !current.command) current.command = value
  }
  return [...byPid.values()]
}

/**
 * Linux `/proc/net/tcp` and `/proc/net/tcp6`: returns the socket inodes that
 * are LISTENing (state 0A) on `port`. The caller maps inode → pid by walking
 * `/proc/<pid>/fd`, which needs the filesystem and lives in main.
 */
export function parseProcNetTcpInodes(text: string, port: number): Set<string> {
  const inodes = new Set<string>()
  const hexPort = port.toString(16).toUpperCase().padStart(4, '0')
  for (const line of text.split('\n')) {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 10 || fields[0] === 'sl') continue
    const local = fields[1]
    const colon = local.lastIndexOf(':')
    if (colon < 0) continue
    if (local.slice(colon + 1).toUpperCase() !== hexPort) continue
    if (fields[3].toUpperCase() !== '0A') continue
    if (fields[9] && fields[9] !== '0') inodes.add(fields[9])
  }
  return inodes
}

/* ------------------------------------------------------------- suggestions */

/**
 * Ports to try when the configured one is taken: the configured port first
 * (it may have been freed since), then the nearest neighbours above and
 * below, staying inside 1024…65535 and out of the OS ephemeral range unless
 * nothing else is left. Deterministic, so the smoke tests can pin the order.
 */
export function candidatePorts(preferred: number, taken: Iterable<number> = [], limit = 12): number[] {
  const blocked = new Set(taken)
  const base = clampPort(preferred, 10808)
  const steady: number[] = []
  const ephemeral: number[] = []
  const seen = new Set<number>()
  const push = (port: number): void => {
    if (port < PORT_MIN || port > PORT_MAX) return
    if (blocked.has(port) || seen.has(port)) return
    seen.add(port)
    if (port >= 49152) ephemeral.push(port)
    else steady.push(port)
  }
  push(base)
  // Walk outwards from the configured port: a neighbour is easier to remember
  // and to whitelist in a firewall than something far away.
  for (let step = 1; step <= 2000 && steady.length < limit; step++) {
    push(base + step)
    push(base - step)
  }
  // A crowded neighbourhood (hundreds of taken ports around the preferred
  // one) still has to yield options, so fall back to the ephemeral range.
  for (let port = 49152; port <= 49352 && steady.length + ephemeral.length < limit; port++) {
    push(port)
  }
  return [...steady, ...ephemeral].slice(0, limit)
}

/**
 * Guard for the destructive action: never kill ourselves, never kill the core
 * we spawned, never kill pid 1 or a non-positive pid. The confirmation dialog
 * lists exactly these pids, and this is the second pair of eyes.
 */
export function isSafeToKill(pid: number, ownPid: number, protectedPids: Iterable<number> = []): boolean {
  if (!Number.isInteger(pid) || pid <= 1) return false
  if (pid === ownPid) return false
  for (const guarded of protectedPids) if (guarded === pid) return false
  return true
}

/**
 * Holder list → one line for the dialog («xray (4321), firefox (77)»).
 * The separator is a parameter because this line ends up inside sentences in
 * three languages; a plain comma reads correctly in all of them.
 */
export function describeHolders(holders: PortHolder[], max = 3, separator = ', '): string {
  const shown = holders.slice(0, max).map((h) => (h.name ? `${h.name} (${h.pid})` : `PID ${h.pid}`))
  if (holders.length > max) shown.push(`+${holders.length - max}`)
  return shown.join(separator)
}

/** Deduplicate holders by pid, preferring an entry that carries a name. */
export function mergeHolders(lists: PortHolder[][]): PortHolder[] {
  const byPid = new Map<number, PortHolder>()
  for (const list of lists) {
    for (const holder of list) {
      if (!Number.isInteger(holder.pid) || holder.pid <= 0) continue
      const existing = byPid.get(holder.pid)
      if (!existing) byPid.set(holder.pid, { ...holder })
      else {
        if (!existing.name && holder.name) existing.name = holder.name
        if (!existing.command && holder.command) existing.command = holder.command
      }
    }
  }
  return [...byPid.values()].sort((a, b) => a.pid - b.pid)
}
