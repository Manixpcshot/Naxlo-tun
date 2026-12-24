/**
 * Local port conflicts — the OS half.
 *
 * Three questions, answered without any dependency:
 *   • can Naxlo bind this port right now?        (`canBind`)
 *   • who is holding it?                         (`findPortHolders`)
 *   • which nearby port is free?                 (`pickFreePort`)
 *
 * Plus the destructive one, `killHolders`, which is only ever reached after
 * the renderer showed the user the exact pid/process list and they confirmed.
 * It refuses our own pid, the Xray child we spawned and anything ≤ 1.
 *
 * Holder lookup is best-effort by design: an unprivileged process cannot see
 * other users' sockets on Linux/macOS, and an empty list is a valid answer —
 * the dialog then offers "pick a free port" and "I'll do it myself" instead.
 */
import { readdir, readFile, readlink } from 'node:fs/promises'
import net from 'node:net'
import { log } from './logger'
import { runHidden } from './proc'
import {
  candidatePorts,
  isSafeToKill,
  mergeHolders,
  parseLsofFields,
  parseNetstatAno,
  parseProcNetTcpInodes,
  parseTasklistCsv,
  type PortHolder,
  type PortProbe
} from '../../shared/ports'

const SCOPE = 'ports'

/**
 * Can we bind `host:port` ourselves? This is the truth that matters for
 * Xray: a connect-probe only sees a port that *answers*, while a socket that
 * is bound and silently dropping (or bound by a service with no listener yet)
 * still makes the core exit with `address already in use`.
 */
export function canBind(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    let settled = false
    const finish = (result: boolean): void => {
      if (settled) return
      settled = true
      server.close(() => resolve(result))
    }
    server.once('error', () => finish(false))
    server.once('listening', () => finish(true))
    try {
      server.listen(port, host)
    } catch {
      finish(false)
    }
  })
}

/** Does something accept connections there? (the old connect-based probe) */
export function isAnswering(host: string, port: number, timeoutMs = 500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket()
    socket.setTimeout(timeoutMs)
    const done = (result: boolean): void => {
      socket.destroy()
      resolve(result)
    }
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
    try {
      socket.connect(port, host)
    } catch {
      done(false)
    }
  })
}

/**
 * One probe: can Naxlo bind it, and does something answer there?
 *
 * Deliberately **spawn-free**. Naming the holder needs `netstat`/`tasklist`/
 * `lsof`, and a failed connect used to run them right at the moment the app
 * was about to ask the user a question — on Windows that is a console window
 * flashing up and closing again. The probe answers with an empty holder list;
 * `findPortHolders` runs later, only when the user picks the destructive
 * action and the confirmation dialog needs names to show.
 */
export async function probePort(host: string, port: number): Promise<PortProbe> {
  const [bindable, answering] = await Promise.all([canBind(host, port), isAnswering(host, port)])
  return { port, state: bindable ? 'free' : answering ? 'answering' : 'bound', holders: [] }
}

/** Who holds `port`, per platform. Empty list = "the OS would not tell us". */
export async function findPortHolders(port: number): Promise<PortHolder[]> {
  try {
    if (process.platform === 'win32') return await windowsHolders(port)
    if (process.platform === 'linux') {
      const fromProc = await linuxProcHolders(port)
      if (fromProc.length > 0) return fromProc
      return mergeHolders([await lsofHolders(port)])
    }
    return mergeHolders([await lsofHolders(port)])
  } catch (err) {
    log.warn(SCOPE, `holder lookup failed for port ${port}`, err)
    return []
  }
}

async function windowsHolders(port: number): Promise<PortHolder[]> {
  // Two hidden calls for the whole answer, not one per holder: `netstat -ano`
  // prints every protocol (TCP, TCPv6, UDP, UDPv6) at once, and a single
  // unfiltered `tasklist` names all of them. Console utilities cost a process
  // each even when they are invisible, so this stays at two.
  const [table, list] = await Promise.all([
    runHidden('netstat', ['-ano']),
    runHidden('tasklist', ['/FO', 'CSV', '/NH'])
  ])
  const names = parseTasklistCsv(list ?? '')
  return mergeHolders([parseNetstatAno(table ?? '', port)]).map((holder) => ({
    ...holder,
    name: names.get(holder.pid) ?? holder.name
  }))
}

async function lsofHolders(port: number): Promise<PortHolder[]> {
  const out = await runHidden('lsof', ['-Fpcn', '-nP', '-i', `:${port}`])
  return out ? parseLsofFields(out) : []
}

/**
 * Linux without lsof: LISTEN inodes from `/proc/net/tcp{,6}` (and any UDP
 * socket on the port), then inode → pid by walking `/proc/<pid>/fd`. Only
 * processes this user may inspect are found, which is exactly what the
 * dialog can act on anyway.
 */
async function linuxProcHolders(port: number): Promise<PortHolder[]> {
  const inodes = new Set<string>()
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    const text = await readFileOrEmpty(file)
    for (const inode of parseProcNetTcpInodes(text, port)) inodes.add(inode)
  }
  for (const file of ['/proc/net/udp', '/proc/net/udp6']) {
    // UDP has no LISTEN state: every socket on the port is a holder.
    const text = await readFileOrEmpty(file)
    for (const line of text.split('\n')) {
      const fields = line.trim().split(/\s+/)
      if (fields.length < 10 || fields[0] === 'sl') continue
      const local = fields[1]
      const colon = local.lastIndexOf(':')
      if (colon < 0) continue
      const hexPort = port.toString(16).toUpperCase().padStart(4, '0')
      if (local.slice(colon + 1).toUpperCase() === hexPort && fields[9] && fields[9] !== '0') {
        inodes.add(fields[9])
      }
    }
  }
  if (inodes.size === 0) return []

  const holders: PortHolder[] = []
  let pids: string[] = []
  try {
    pids = (await readdir('/proc')).filter((entry) => /^\d+$/.test(entry))
  } catch {
    return []
  }
  for (const pidText of pids) {
    const pid = Number(pidText)
    let fds: string[] = []
    try {
      fds = await readdir(`/proc/${pidText}/fd`)
    } catch {
      continue // another user's process — invisible to us, and not ours to kill
    }
    let matched = false
    for (const fd of fds) {
      try {
        const target = await readlink(`/proc/${pidText}/fd/${fd}`)
        const match = /^socket:\[(\d+)\]$/.exec(target)
        if (match && inodes.has(match[1])) {
          matched = true
          break
        }
      } catch {
        /* a fd that vanished mid-scan is not an error */
      }
    }
    if (!matched) continue
    const name = (await readFileOrEmpty(`/proc/${pidText}/comm`)).trim()
    const cmdline = (await readFileOrEmpty(`/proc/${pidText}/cmdline`)).replace(/\0/g, ' ').trim()
    holders.push({ pid, name, command: cmdline || undefined, protocol: 'tcp' })
  }
  return holders
}

async function readFileOrEmpty(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return ''
  }
}

export interface KillReport {
  killed: PortHolder[]
  /** Refused by the safety guard (ourselves, the core, pid ≤ 1). */
  refused: PortHolder[]
  /** Signalled but still alive afterwards. */
  failed: PortHolder[]
}

/**
 * Terminate confirmed holders. POSIX gets SIGTERM, a grace period, then
 * SIGKILL; Windows gets `taskkill /T /F`. The report tells the UI exactly
 * what happened so it can retry with the "pick a free port" path.
 */
export async function killHolders(holders: PortHolder[], protectedPids: number[] = []): Promise<KillReport> {
  const report: KillReport = { killed: [], refused: [], failed: [] }
  for (const holder of holders) {
    if (!isSafeToKill(holder.pid, process.pid, protectedPids)) {
      report.refused.push(holder)
      continue
    }
    const ok = process.platform === 'win32' ? await windowsKill(holder.pid) : await posixKill(holder.pid)
    if (ok) report.killed.push(holder)
    else report.failed.push(holder)
  }
  if (report.killed.length > 0) {
    log.info(SCOPE, `freed a port by closing ${report.killed.map((h) => `${h.name || 'pid'} ${h.pid}`).join(', ')}`)
  }
  return report
}

async function windowsKill(pid: number): Promise<boolean> {
  const killed = await runHidden('taskkill', ['/PID', String(pid), '/T', '/F'], { timeoutMs: 6000 })
  if (killed === null) return false
  await sleep(300)
  // Believe it only when the process is really gone: `tasklist` answers an
  // INFO line (no CSV rows) for a pid that no longer exists.
  const listed = await runHidden('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'])
  return listed !== null && !parseTasklistCsv(listed).has(pid)
}

async function posixKill(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    return false
  }
  for (let i = 0; i < 10; i++) {
    await sleep(150)
    if (!processAlive(pid)) return true
  }
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    return !processAlive(pid)
  }
  await sleep(300)
  return !processAlive(pid)
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Ask the OS for any free loopback port (used for the core's stats API). */
export function pickEphemeralPort(host: string): Promise<number | null> {
  return new Promise((resolve) => {
    const server = net.createServer()
    let settled = false
    const finish = (port: number | null): void => {
      if (settled) return
      settled = true
      server.close(() => resolve(port))
    }
    server.once('error', () => finish(null))
    server.once('listening', () => {
      const address = server.address()
      finish(typeof address === 'object' && address && address.port > 0 ? address.port : null)
    })
    try {
      server.listen(0, host)
    } catch {
      finish(null)
    }
  })
}

/**
 * The first candidate that Naxlo can actually bind: the configured port,
 * then its neighbours (`candidatePorts` in shared/ports.ts), then whatever
 * the OS hands out. Null means the machine has no free port at all.
 */
export async function pickFreePort(host: string, preferred: number, alsoTaken: number[] = []): Promise<number | null> {
  for (const port of candidatePorts(preferred, alsoTaken)) {
    if (await canBind(host, port)) return port
  }
  return pickEphemeralPort(host)
}
