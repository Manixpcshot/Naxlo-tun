/**
 * The FPN bridge: a loopback SOCKS5 listener that speaks Fastly upstream.
 *
 * Xray already does everything hard — TUN capture, routing, muxing, statistics — so the
 * Mozilla VPN product is bolted on as an *upstream*, not as a replacement. This bridge
 * accepts a SOCKS5 CONNECT from Xray's outbound and turns it into an HTTPS `CONNECT`
 * towards a Fastly-hosted egress, carrying a rotating `Proxy-Authorization: Bearer` pass.
 * Every existing mode (local proxy, system proxy, whole-system TUN) therefore works with
 * Firefox VPN unchanged, and an FPN exit looks like just another server in the list.
 *
 * Two transports are supported. HTTP/2 multiplexes many tunnels over one TLS session to
 * the edge, which is the default and the efficient path. HTTP/1.1 opens one TLS connection
 * per tunnel — slower, but it survives networks that reset long-lived multiplexed streams.
 * HTTP/3 is deliberately absent: it needs QUIC, which Node does not provide.
 *
 * Only TCP to ports 80/443/8080/8443 is tunnelled — that is all Fastly allows.
 */

import { createServer, type Server, type Socket } from 'node:net'
import { connect as tlsConnect, type TLSSocket } from 'node:tls'
import { connect as h2Connect, type ClientHttp2Session, type ClientHttp2Stream } from 'node:http2'
import {
  ALLOWED_TCP_PORTS,
  PING_ATTEMPTS,
  PING_PARALLEL,
  PING_TARGET_HOST,
  PING_TARGET_PORT,
  PING_TOTAL_LIMIT_MS,
  SOCKS5_AUTH_NONE,
  SOCKS5_AUTH_REJECTED,
  SOCKS5_CMD_CONNECT,
  SOCKS5_REPLY_COMMAND_UNSUPPORTED,
  SOCKS5_REPLY_GENERAL_FAILURE,
  SOCKS5_REPLY_GRANTED,
  SOCKS5_REPLY_HOST_UNREACHABLE,
  SOCKS5_REPLY_NOT_ALLOWED,
  connectRequestLine,
  isAllowedPort,
  parseConnectResponse,
  parseSocksGreeting,
  parseSocksRequest,
  socksMethodChoice,
  socksReply,
  type ConnectCandidate
} from '../../../shared/fpn'
import { log } from '../logger'

/** Everything the bridge needs from the FPN engine, without owning any of it. */
export interface TunnelProvider {
  /** The current proxy pass, or null when there is no usable one. */
  bearer(): string | null
  /** The Firefox User-Agent the control plane and Fastly expect. */
  userAgent(): string
  /** Where to exit from right now. */
  candidate(): ConnectCandidate | null
  transport(): 'h1' | 'h2'
  /** Called when an upstream attempt failed, so the engine can fail over. */
  onUpstreamFailure(candidate: ConnectCandidate, reason: string): void
  /** Called when a tunnel was established successfully. */
  onUpstreamSuccess(candidate: ConnectCandidate): void
}

/** How long an idle HTTP/2 session is kept before being closed. */
const H2_SESSION_IDLE_MS = 60_000
/** How long a pre-connected spare HTTP/1.1 TLS socket stays usable. */
const H1_SPARE_MAX_AGE_MS = 20_000
/** Spare sockets kept per edge, saving a handshake on the next tunnel. */
const H1_SPARE_LIMIT = 2
/** Timeout for the upstream CONNECT exchange, not for the tunnel itself. */
const CONNECT_TIMEOUT_MS = 15_000
/** A tunnel that moves nothing for this long is dropped. */
const TUNNEL_IDLE_MS = 5 * 60_000

interface H2Session {
  session: ClientHttp2Session
  host: string
  port: number
  lastUsedMs: number
  streams: number
  broken: boolean
}

interface SpareSocket {
  socket: TLSSocket
  host: string
  port: number
  createdAtMs: number
}

/**
 * The bridge itself.
 *
 * One instance lives in the main process. It is started before Xray connects and stopped
 * after it, so an FPN exit never leaves a listener behind.
 */
export class FpnBridge {
  private readonly provider: TunnelProvider
  private server: Server | null = null
  private readonly h2Sessions = new Map<string, H2Session>()
  private readonly spares: SpareSocket[] = []
  private readonly tunnels = new Set<Socket>()
  private requestedPort: number
  private actualPort: number | null = null
  private stopping = false

  constructor(provider: TunnelProvider, port: number) {
    this.provider = provider
    this.requestedPort = port
  }

  get port(): number | null {
    return this.actualPort
  }

  get listening(): boolean {
    return this.server !== null && this.actualPort !== null
  }

  get activeTunnels(): number {
    return this.tunnels.size
  }

  /** Lets the engine move the bridge when its port is taken. */
  setPort(port: number): void {
    this.requestedPort = port
  }

  /** Starts listening on loopback. Resolves with the port actually bound. */
  async start(): Promise<number> {
    if (this.server) return this.actualPort ?? this.requestedPort
    this.stopping = false

    const server = createServer((socket) => {
      this.handleClient(socket).catch((error) => {
        log.info('fpn', `bridge: client handling failed (${reasonOf(error)})`)
        destroy(socket)
      })
    })
    server.on('error', (error) => {
      log.error('fpn', `bridge: listener failed (${reasonOf(error)})`)
    })

    this.server = server
    const port = await new Promise<number>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.removeListener('error', onError)
        reject(error)
      }
      server.once('error', onError)
      server.listen(this.requestedPort, '127.0.0.1', () => {
        server.removeListener('error', onError)
        const address = server.address()
        resolve(typeof address === 'object' && address ? address.port : this.requestedPort)
      })
    })

    this.actualPort = port
    log.info('fpn', `bridge listening on 127.0.0.1:${port} (transport ${this.provider.transport()})`)
    return port
  }

  /** Stops the listener and tears down every tunnel and upstream session. */
  async stop(): Promise<void> {
    this.stopping = true
    const server = this.server
    this.server = null
    const port = this.actualPort
    this.actualPort = null

    for (const socket of [...this.tunnels]) destroy(socket)
    this.tunnels.clear()
    for (const spare of this.spares.splice(0)) destroy(spare.socket)
    for (const entry of [...this.h2Sessions.values()]) closeSession(entry)
    this.h2Sessions.clear()

    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    if (port !== null) log.info('fpn', `bridge stopped (was 127.0.0.1:${port})`)
  }

  /* ------------------------------------------------------------ client side */

  private async handleClient(socket: Socket): Promise<void> {
    socket.setNoDelay(true)
    this.tunnels.add(socket)
    socket.once('close', () => this.tunnels.delete(socket))

    // --- SOCKS5 greeting
    const greeting = await readHandshake(socket, (buffer) => parseSocksGreeting(buffer))
    if (!greeting) return
    if (!greeting.value.methods.includes(SOCKS5_AUTH_NONE)) {
      // Xray never offers a method we do not implement; refuse rather than mis-auth.
      write(socket, socksMethodChoice(SOCKS5_AUTH_REJECTED))
      return
    }
    write(socket, socksMethodChoice(SOCKS5_AUTH_NONE))

    // --- SOCKS5 request
    const parsedRequest = await readHandshake(socket, (buffer) => parseSocksRequest(buffer), greeting.rest)
    if (!parsedRequest) return
    const request = parsedRequest.value
    if (request.command !== SOCKS5_CMD_CONNECT) {
      write(socket, socksReply(SOCKS5_REPLY_COMMAND_UNSUPPORTED, request.host || '0.0.0.0', request.port || 0))
      return
    }
    if (!isAllowedPort(request.port)) {
      // Fastly tunnels only these TCP ports; saying so beats a hanging connection.
      write(socket, socksReply(SOCKS5_REPLY_NOT_ALLOWED, request.host || '0.0.0.0', request.port))
      log.info('fpn', `bridge: refused ${request.host}:${request.port} (allowed: ${ALLOWED_TCP_PORTS.join('/')})`)
      return
    }

    const bearer = this.provider.bearer()
    const candidate = this.provider.candidate()
    if (!bearer || !candidate) {
      write(socket, socksReply(SOCKS5_REPLY_GENERAL_FAILURE, request.host, request.port))
      log.info('fpn', 'bridge: refused a tunnel — no proxy pass or no exit location yet')
      return
    }

    let upstream: Socket | null = null
    try {
      upstream = await this.openUpstream(candidate, bearer, request.host, request.port)
    } catch (error) {
      const reason = reasonOf(error)
      this.provider.onUpstreamFailure(candidate, reason)
      write(socket, socksReply(SOCKS5_REPLY_HOST_UNREACHABLE, request.host, request.port))
      log.info('fpn', `bridge: CONNECT ${request.host}:${request.port} via ${candidate.host} failed (${reason})`)
      return
    }

    this.provider.onUpstreamSuccess(candidate)
    write(socket, socksReply(SOCKS5_REPLY_GRANTED, request.host, request.port))
    pipe(socket, upstream)
  }

  /* ---------------------------------------------------------- upstream side */

  /** Establishes the CONNECT tunnel and returns the byte stream to splice into. */
  private async openUpstream(
    candidate: ConnectCandidate,
    bearer: string,
    targetHost: string,
    targetPort: number
  ): Promise<Socket> {
    if (this.provider.transport() === 'h2') {
      return this.openViaH2(candidate, bearer, targetHost, targetPort)
    }
    return this.openViaH1(candidate, bearer, targetHost, targetPort)
  }

  private async openViaH2(
    candidate: ConnectCandidate,
    bearer: string,
    targetHost: string,
    targetPort: number
  ): Promise<Socket> {
    const entry = await this.h2SessionFor(candidate)
    const authority = `${targetHost}:${targetPort}`
    const stream: ClientHttp2Stream = await new Promise((resolve, reject) => {
      let settled = false
      const request = entry.session.request(
        {
          ':method': 'CONNECT',
          ':authority': authority,
          'proxy-authorization': `Bearer ${bearer}`,
          'user-agent': this.provider.userAgent()
        },
        // Firefox never advertises a protocol on a CONNECT; end-to-end only.
        { endStream: false }
      )
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        request.destroy()
        reject(new Error('CONNECT timed out'))
      }, CONNECT_TIMEOUT_MS)

      request.once('response', (headers) => {
        if (settled) return
        const status = Number(headers[':status'])
        if (status !== 200) {
          settled = true
          clearTimeout(timer)
          request.destroy()
          reject(new Error(`CONNECT refused with ${status}`))
          return
        }
        settled = true
        clearTimeout(timer)
        resolve(request)
      })
      request.once('error', (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      })
      // A stream closed before any response means the edge dropped it.
      request.once('close', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(new Error('CONNECT closed without a response'))
      })
    })

    entry.streams += 1
    entry.lastUsedMs = Date.now()
    stream.once('close', () => {
      entry.streams = Math.max(0, entry.streams - 1)
      entry.lastUsedMs = Date.now()
    })
    // An HTTP/2 stream is a Duplex, which is exactly what the pipe helper wants.
    stream.setTimeout(TUNNEL_IDLE_MS, () => stream.destroy())
    return stream as unknown as Socket
  }

  /** Returns a live HTTP/2 session to this edge, opening one when needed. */
  private async h2SessionFor(candidate: ConnectCandidate): Promise<H2Session> {
    const key = `${candidate.host}:${candidate.port}`
    const existing = this.h2Sessions.get(key)
    if (existing && !existing.broken && !existing.session.destroyed && !existing.session.closed) {
      existing.lastUsedMs = Date.now()
      return existing
    }
    if (existing) {
      this.h2Sessions.delete(key)
      closeSession(existing)
    }

    const session = h2Connect(`https://${candidate.host}:${candidate.port}`, {
      servername: candidate.host,
      // Firefox's own VPN negotiates h2 on these edges.
      ALPNProtocols: ['h2'],
      rejectUnauthorized: true
    })
    const entry: H2Session = { session, host: candidate.host, port: candidate.port, lastUsedMs: Date.now(), streams: 0, broken: false }

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('HTTP/2 session timed out')), CONNECT_TIMEOUT_MS)
      session.once('connect', () => {
        clearTimeout(timer)
        resolve()
      })
      session.once('error', (error) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      })
    })

    session.on('error', (error) => {
      entry.broken = true
      log.info('fpn', `bridge: HTTP/2 session to ${key} failed (${reasonOf(error)})`)
      this.h2Sessions.delete(key)
    })
    session.on('goaway', (code) => {
      // A GOAWAY means "stop opening streams here"; the next tunnel makes a new session.
      entry.broken = true
      this.h2Sessions.delete(key)
      log.info('fpn', `bridge: edge ${key} sent GOAWAY ${code}`)
    })
    session.on('close', () => {
      if (this.h2Sessions.get(key) === entry) this.h2Sessions.delete(key)
    })
    session.setTimeout(H2_SESSION_IDLE_MS)

    this.h2Sessions.set(key, entry)
    return entry
  }

  private async openViaH1(
    candidate: ConnectCandidate,
    bearer: string,
    targetHost: string,
    targetPort: number
  ): Promise<Socket> {
    const socket = await this.acquireH1Socket(candidate)
    const head = connectRequestLine(targetHost, targetPort, bearer, this.provider.userAgent())

    const parsed = await new Promise<{ status: number; end: number; head: string }>((resolve, reject) => {
      let buffer = Buffer.alloc(0)
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        reject(new Error('CONNECT timed out'))
      }, CONNECT_TIMEOUT_MS)

      const onData = (chunk: Buffer): void => {
        if (settled) return
        buffer = Buffer.concat([buffer, chunk])
        const text = buffer.toString('latin1')
        const response = parseConnectResponse(text)
        if (!response) {
          if (buffer.length > 32 * 1024) {
            settled = true
            clearTimeout(timer)
            socket.removeListener('data', onData)
            reject(new Error('CONNECT response too large'))
          }
          return
        }
        settled = true
        clearTimeout(timer)
        socket.removeListener('data', onData)
        resolve({ status: response.status, end: response.end, head: text })
      }
      socket.once('error', (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      })
      socket.on('data', onData)
      socket.write(head)
    })

    if (parsed.status !== 200) {
      destroy(socket)
      throw new Error(`CONNECT refused with ${parsed.status}`)
    }

    // Anything the edge already sent after the response head belongs to the tunnel.
    const leftover = Buffer.from(parsed.head.slice(parsed.end), 'latin1')
    if (leftover.length > 0) socket.unshift(leftover)
    socket.setTimeout(TUNNEL_IDLE_MS, () => destroy(socket))
    return socket
  }

  /** Takes a pre-connected spare TLS socket, or opens one. */
  private async acquireH1Socket(candidate: ConnectCandidate): Promise<TLSSocket> {
    const now = Date.now()
    for (let i = this.spares.length - 1; i >= 0; i--) {
      const spare = this.spares[i]
      if (now - spare.createdAtMs > H1_SPARE_MAX_AGE_MS || spare.socket.destroyed) {
        destroy(spare.socket)
        this.spares.splice(i, 1)
        continue
      }
      if (spare.host === candidate.host && spare.port === candidate.port) {
        this.spares.splice(i, 1)
        return spare.socket
      }
    }
    return this.connectH1(candidate)
  }

  private connectH1(candidate: ConnectCandidate): Promise<TLSSocket> {
    return new Promise((resolve, reject) => {
      const socket = tlsConnect(
        {
          host: candidate.host,
          port: candidate.port,
          servername: candidate.host,
          // The edge's certificate is for its own hostname, not the tunnel target.
          ALPNProtocols: ['http/1.1'],
          rejectUnauthorized: true
        },
        () => {
          clearTimeout(timer)
          socket.removeListener('error', onError)
          socket.setNoDelay(true)
          resolve(socket)
        }
      )
      const timer = setTimeout(() => {
        destroy(socket)
        reject(new Error('TLS handshake timed out'))
      }, CONNECT_TIMEOUT_MS)
      const onError = (error: Error): void => {
        clearTimeout(timer)
        reject(error)
      }
      socket.once('error', onError)
    })
  }

  /** Keeps a couple of handshaked sockets ready so the next tunnel starts faster. */
  warmSpares(candidate: ConnectCandidate): void {
    if (this.provider.transport() !== 'h1') return
    const matching = this.spares.filter((s) => s.host === candidate.host && s.port === candidate.port).length
    if (matching >= H1_SPARE_LIMIT) return
    this.connectH1(candidate)
      .then((socket) => {
        if (this.stopping || this.spares.length >= H1_SPARE_LIMIT * 2) {
          destroy(socket)
          return
        }
        socket.setTimeout(H1_SPARE_MAX_AGE_MS, () => {
          const at = this.spares.findIndex((s) => s.socket === socket)
          if (at >= 0) this.spares.splice(at, 1)
          destroy(socket)
        })
        this.spares.push({ socket, host: candidate.host, port: candidate.port, createdAtMs: Date.now() })
      })
      .catch(() => {
        // A spare is an optimisation; failing to prepare one must not surface anywhere.
      })
  }

  /* ------------------------------------------------------------- speed test */

  /**
   * Measures every location by opening a real CONNECT through an established session.
   *
   * A TLS handshake to the edge says nothing: all locations share Fastly's anycast, so the
   * same handful of machines answer everywhere. Only the round-trip of a CONNECT to a
   * distant origin separates them.
   */
  async pingLocations(
    targets: ConnectCandidate[],
    onProgress?: (done: number, total: number) => void
  ): Promise<Map<string, number>> {
    const bearer = this.provider.bearer()
    if (!bearer) throw new Error('No proxy pass — sign in first')
    const results = new Map<string, number>()
    const deadline = Date.now() + PING_TOTAL_LIMIT_MS
    let done = 0

    // One candidate per location keeps the test to a single round-trip per country.
    const queue = dedupeByCountry(targets)
    const workers = Math.min(PING_PARALLEL, Math.max(1, queue.length))

    const runOne = async (candidate: ConnectCandidate): Promise<void> => {
      let best: number | null = null
      for (let attempt = 0; attempt < PING_ATTEMPTS; attempt++) {
        if (Date.now() > deadline) break
        const startedAt = Date.now()
        let stream: Socket | null = null
        try {
          stream = await this.openUpstream(candidate, bearer, PING_TARGET_HOST, PING_TARGET_PORT)
          const elapsed = Date.now() - startedAt
          if (best === null || elapsed < best) best = elapsed
        } catch {
          // A location that never answers is simply not a candidate.
        } finally {
          if (stream) destroy(stream)
        }
      }
      if (best !== null) results.set(candidate.countryCode, best)
      done++
      onProgress?.(done, queue.length)
    }

    let next = 0
    await Promise.all(
      Array.from({ length: workers }, async () => {
        while (next < queue.length && Date.now() < deadline) {
          const candidate = queue[next++]
          await runOne(candidate)
        }
      })
    )
    return results
  }

  /** Closes idle HTTP/2 sessions; called on a timer by the engine. */
  pruneIdleSessions(): void {
    const now = Date.now()
    for (const [key, entry] of [...this.h2Sessions]) {
      if (entry.streams === 0 && now - entry.lastUsedMs > H2_SESSION_IDLE_MS) {
        this.h2Sessions.delete(key)
        closeSession(entry)
      }
    }
    for (let i = this.spares.length - 1; i >= 0; i--) {
      const spare = this.spares[i]
      if (spare.socket.destroyed || now - spare.createdAtMs > H1_SPARE_MAX_AGE_MS) {
        destroy(spare.socket)
        this.spares.splice(i, 1)
      }
    }
  }
}

/* ------------------------------------------------------------------ helpers */

function dedupeByCountry(candidates: ConnectCandidate[]): ConnectCandidate[] {
  const seen = new Set<string>()
  const out: ConnectCandidate[] = []
  for (const candidate of candidates) {
    const key = candidate.countryCode || candidate.host
    if (seen.has(key)) continue
    seen.add(key)
    out.push(candidate)
  }
  return out
}

function closeSession(entry: H2Session): void {
  try {
    entry.session.close()
  } catch {
    /* already gone */
  }
  try {
    entry.session.destroy()
  } catch {
    /* already gone */
  }
}

/** Reads a SOCKS5 header, tolerating its arrival in several TCP segments. */
async function readHandshake<T extends { consumed: number }>(
  socket: Socket,
  parse: (buffer: Uint8Array) => T | null,
  initial?: Buffer
): Promise<{ value: T; rest: Buffer } | null> {
  let buffer = initial ?? Buffer.alloc(0)
  const deadline = Date.now() + CONNECT_TIMEOUT_MS

  for (;;) {
    const parsed = parse(buffer)
    if (parsed) {
      return { value: parsed, rest: buffer.subarray(parsed.consumed) }
    }
    if (Date.now() > deadline) return null
    if (buffer.length > 4096) return null

    const chunk = await readChunk(socket)
    if (chunk === null) return null
    buffer = Buffer.concat([buffer, chunk])
  }
}

function readChunk(socket: Socket): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const onData = (chunk: Buffer): void => {
      cleanup()
      resolve(chunk)
    }
    const onClose = (): void => {
      cleanup()
      resolve(null)
    }
    const onError = (): void => {
      cleanup()
      resolve(null)
    }
    const cleanup = (): void => {
      socket.removeListener('data', onData)
      socket.removeListener('close', onClose)
      socket.removeListener('error', onError)
    }
    socket.once('data', onData)
    socket.once('close', onClose)
    socket.once('error', onError)
  })
}

/** Splices two duplex streams, closing both when either ends. */
function pipe(a: Socket, b: Socket): void {
  let closed = false
  const finish = (): void => {
    if (closed) return
    closed = true
    destroy(a)
    destroy(b)
  }
  a.on('error', finish)
  b.on('error', finish)
  a.on('close', finish)
  b.on('close', finish)
  a.pipe(b)
  b.pipe(a)
}

function write(socket: Socket, data: Uint8Array): void {
  if (socket.destroyed || socket.writableEnded) return
  try {
    socket.write(Buffer.from(data))
  } catch {
    destroy(socket)
  }
}

function destroy(socket: Socket | null): void {
  if (!socket) return
  try {
    socket.destroy()
  } catch {
    /* already destroyed */
  }
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
