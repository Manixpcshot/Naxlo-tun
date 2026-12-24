/**
 * Session traffic accounting — the pure half.
 *
 * Two independent sources feed the «data used in this session» readout:
 *
 *   1. `core`  — Xray's own counters, read over the core's gRPC API
 *      (`StatsService.QueryStats`). Exact, and available in both proxy and
 *      TUN mode because every inbound we create is tagged and counted.
 *   2. `iface` — operating-system interface counters, sampled before and
 *      after. Used only when the core API cannot be reached; it measures the
 *      whole machine, so the UI always labels it an estimate.
 *
 * Everything here is dependency-free and side-effect-free so the smoke tests
 * can pin the wire format: gRPC framing, the hand-rolled protobuf codec, the
 * counter-name grammar and each OS counter parser.
 *
 * Wire details (kept in one place because they are easy to get subtly wrong):
 *   • gRPC frame: 1 byte compressed-flag (always 0 here) + 4 bytes
 *     big-endian payload length + payload. A frame may arrive split across
 *     several HTTP/2 DATA chunks, so `createGrpcDeframer()` buffers.
 *   • QueryStatsRequest  { string name = 1; bool reset = 2; }  — an empty
 *     message asks for every counter, which is what we want.
 *   • QueryStatsResponse { repeated Stat stat = 1 } and
 *     GetStatsResponse   { Stat stat = 1 } share the shape, so one decoder
 *     serves both: field 1, wire type 2, each holding
 *     Stat { string name = 1; int64 value = 2 }.
 *   • Counter names are `kind>>>tag>>>traffic>>>direction`, for example
 *     `inbound>>>naxlo-socks>>>traffic>>>uplink`. On an *inbound*, uplink is
 *     what the local apps handed to Xray (the user's upload) and downlink is
 *     what Xray handed back (the user's download).
 */

/** Where a traffic number came from — `iface` numbers are estimates. */
export type TrafficSource = 'core' | 'iface'

export interface TrafficTotals {
  upBytes: number
  downBytes: number
}

/** One reading of the open session, pushed to the renderer through state. */
export interface TrafficSample extends TrafficTotals {
  /** null until the first successful reading. */
  source: TrafficSource | null
  /** True when the totals came from OS interface counters, not the core. */
  estimate: boolean
  /** Bytes/second over the last poll, for the live rate readout. */
  upRate: number
  downRate: number
  at: number
}

/* --------------------------------------------------------------- varints */

/** Protobuf base-128 varint. Values above 2^53 are clamped (never reached). */
export function encodeVarint(value: number): number[] {
  let v = Math.max(0, Math.floor(value))
  const out: number[] = []
  do {
    let byte = v & 0x7f
    v = Math.floor(v / 128)
    if (v > 0) byte |= 0x80
    out.push(byte)
  } while (v > 0)
  return out
}

export interface VarintRead {
  value: number
  /** Offset just past the varint, or -1 when the buffer ended mid-varint. */
  next: number
}

export function decodeVarint(buf: Uint8Array, offset: number): VarintRead {
  let value = 0
  let shift = 1
  let i = offset
  while (i < buf.length) {
    const byte = buf[i]
    value += (byte & 0x7f) * shift
    i += 1
    if ((byte & 0x80) === 0) return { value, next: i }
    shift *= 128
    if (shift > Number.MAX_SAFE_INTEGER) return { value: Number.MAX_SAFE_INTEGER, next: i }
  }
  return { value: 0, next: -1 }
}

/* ------------------------------------------------------- protobuf messages */

/**
 * `QueryStatsRequest` with every counter requested. `reset` is left out when
 * false so the payload stays empty — Xray treats a missing field as the
 * default, and empty means "give me the whole table".
 */
export function encodeQueryStatsRequest(reset = false): Uint8Array {
  const bytes: number[] = []
  if (reset) {
    // field 2, wire type 0 (varint) → tag byte 0x10
    bytes.push(0x10, 0x01)
  }
  return Uint8Array.from(bytes)
}

export interface StatCounter {
  name: string
  value: number
}

/**
 * Decode a `QueryStatsResponse` (or `GetStatsResponse`) payload into counters.
 * Unknown fields are skipped by wire type, so a future Xray adding fields
 * cannot break the reader.
 */
export function decodeStatList(payload: Uint8Array): StatCounter[] {
  const out: StatCounter[] = []
  let i = 0
  while (i < payload.length) {
    const key = decodeVarint(payload, i)
    if (key.next < 0) break
    i = key.next
    const field = key.value >> 3
    const wire = key.value & 0x7
    if (wire === 2) {
      const len = decodeVarint(payload, i)
      if (len.next < 0) break
      i = len.next
      const end = i + len.value
      if (end > payload.length) break
      if (field === 1) {
        const stat = decodeStat(payload.subarray(i, end))
        if (stat) out.push(stat)
      }
      i = end
      continue
    }
    if (wire === 0) {
      const skip = decodeVarint(payload, i)
      if (skip.next < 0) break
      i = skip.next
      continue
    }
    if (wire === 5) {
      i += 4
      continue
    }
    if (wire === 1) {
      i += 8
      continue
    }
    break // groups (3/4) are not used by this API — stop rather than guess
  }
  return out
}

/** `Stat { string name = 1; int64 value = 2 }`. */
function decodeStat(payload: Uint8Array): StatCounter | null {
  let name = ''
  let value = 0
  let i = 0
  while (i < payload.length) {
    const key = decodeVarint(payload, i)
    if (key.next < 0) break
    i = key.next
    const field = key.value >> 3
    const wire = key.value & 0x7
    if (field === 1 && wire === 2) {
      const len = decodeVarint(payload, i)
      if (len.next < 0) break
      i = len.next
      const end = i + len.value
      if (end > payload.length) break
      name = utf8(payload.subarray(i, end))
      i = end
      continue
    }
    if (field === 2 && wire === 0) {
      const v = decodeVarint(payload, i)
      if (v.next < 0) break
      value = v.value
      i = v.next
      continue
    }
    // Skip anything else by wire type.
    if (wire === 0) {
      const skip = decodeVarint(payload, i)
      if (skip.next < 0) break
      i = skip.next
      continue
    }
    if (wire === 2) {
      const len = decodeVarint(payload, i)
      if (len.next < 0) break
      i = len.next + len.value
      continue
    }
    if (wire === 5) {
      i += 4
      continue
    }
    if (wire === 1) {
      i += 8
      continue
    }
    break
  }
  return name === '' ? null : { name, value }
}

function utf8(bytes: Uint8Array): string {
  return typeof TextDecoder !== 'undefined'
    ? new TextDecoder('utf-8').decode(bytes)
    : Buffer.from(bytes).toString('utf8')
}

/* ------------------------------------------------------------ gRPC frames */

/** Wrap a protobuf message in the 5-byte gRPC length prefix. */
export function frameGrpcMessage(payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(payload.length + 5)
  frame[0] = 0 // not compressed
  const view = new DataView(frame.buffer)
  view.setUint32(1, payload.length, false)
  frame.set(payload, 5)
  return frame
}

export interface GrpcDeframer {
  /** Feed one HTTP/2 DATA chunk; get back every message it completed. */
  push(chunk: Uint8Array): Uint8Array[]
}

/**
 * Reassemble gRPC messages from arbitrary DATA-chunk boundaries. A trailer
 * frame (compressed flag ≠ 0) is dropped: this API never compresses, and
 * guessing at an unknown codec would only produce wrong numbers.
 */
export function createGrpcDeframer(): GrpcDeframer {
  let buffer = new Uint8Array(0)
  return {
    push(chunk: Uint8Array): Uint8Array[] {
      const joined = new Uint8Array(buffer.length + chunk.length)
      joined.set(buffer, 0)
      joined.set(chunk, buffer.length)
      buffer = joined
      const messages: Uint8Array[] = []
      for (;;) {
        if (buffer.length < 5) break
        const flag = buffer[0]
        const length =
          (buffer[1] << 24) | (buffer[2] << 16) | (buffer[3] << 8) | buffer[4]
        if (length < 0 || buffer.length < 5 + length) break
        const message = buffer.subarray(5, 5 + length)
        buffer = buffer.subarray(5 + length)
        if (flag === 0) messages.push(Uint8Array.from(message))
      }
      return messages
    }
  }
}

/* ------------------------------------------------- counter name aggregation */

export interface ParsedCounter {
  /** 'inbound' | 'outbound' | 'user' | … */
  kind: string
  tag: string
  /** 'uplink' | 'downlink' */
  direction: string
}

/** Parse `kind>>>tag>>>traffic>>>direction`; null for anything else. */
export function parseCounterName(name: string): ParsedCounter | null {
  const parts = name.split('>>>')
  if (parts.length !== 4 || parts[2] !== 'traffic') return null
  const [kind, tag, , direction] = parts
  if (!kind || !tag || (direction !== 'uplink' && direction !== 'downlink')) return null
  return { kind, tag, direction }
}

/**
 * Sum the inbound counters of the tags we created. Returns null when the
 * table holds none of them, so the caller can fall back to interface
 * counters instead of showing a misleading zero.
 */
export function sumInboundCounters(counters: StatCounter[], tags: string[]): TrafficTotals | null {
  const wanted = new Set(tags)
  let up = 0
  let down = 0
  let seen = 0
  for (const counter of counters) {
    const parsed = parseCounterName(counter.name)
    if (!parsed || parsed.kind !== 'inbound' || !wanted.has(parsed.tag)) continue
    if (!Number.isFinite(counter.value) || counter.value < 0) continue
    seen += 1
    if (parsed.direction === 'uplink') up += counter.value
    else down += counter.value
  }
  return seen === 0 ? null : { upBytes: up, downBytes: down }
}

/* --------------------------------------------------- interface counter text */

export interface IfaceCounters {
  name: string
  rxBytes: number
  txBytes: number
}

const LOOPBACK = /^lo(opback)?\d*$/i

/** Interfaces that never carry tunnel traffic and are skipped in the sum. */
export function isCountedInterface(name: string): boolean {
  if (!name) return false
  if (LOOPBACK.test(name)) return false
  // macOS tunnel helpers and virtual bridges that duplicate another counter
  if (/^(gif|stf|utun|bridge|awdl|llw|anpi|ap1|X25|sl|ppp)/i.test(name)) return false
  return true
}

/**
 * Linux `/proc/net/dev`: `name: rx-bytes rx-packets … tx-bytes …` with the
 * transmit block starting at column 8 (after the colon-split).
 */
export function parseProcNetDev(text: string): IfaceCounters[] {
  const out: IfaceCounters[] = []
  for (const line of text.split('\n')) {
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const name = line.slice(0, colon).trim()
    const fields = line.slice(colon + 1).trim().split(/\s+/)
    if (!name || fields.length < 9) continue
    const rx = Number(fields[0])
    const tx = Number(fields[8])
    if (!Number.isFinite(rx) || !Number.isFinite(tx)) continue
    out.push({ name, rxBytes: Math.max(0, rx), txBytes: Math.max(0, tx) })
  }
  return out
}

/**
 * macOS `netstat -ib`:
 * `Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll`.
 *
 * An interface appears once per address, so the largest byte count per name
 * is the interface total. Column counts vary (a row without a network or
 * address is shorter), so the header decides where `Ibytes`/`Obytes` are when
 * there is one; otherwise the counters are counted from the right, where the
 * layout is stable. Rows that yield no numbers are ignored, never guessed at.
 */
export function parseNetstatIb(text: string): IfaceCounters[] {
  const best = new Map<string, IfaceCounters>()
  let rxAt = -1
  let txAt = -1
  for (const line of text.split('\n')) {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 5) continue
    if (fields[0] === 'Name') {
      rxAt = fields.indexOf('Ibytes')
      txAt = fields.indexOf('Obytes')
      continue
    }
    const rx = Number(rxAt >= 0 && fields.length > rxAt ? fields[rxAt] : fields[fields.length - 5])
    const tx = Number(txAt >= 0 && fields.length > txAt ? fields[txAt] : fields[fields.length - 2])
    if (!Number.isFinite(rx) || !Number.isFinite(tx)) continue
    const name = fields[0]
    if (!name) continue
    const previous = best.get(name)
    if (!previous || rx > previous.rxBytes || tx > previous.txBytes) {
      best.set(name, { name, rxBytes: Math.max(0, rx), txBytes: Math.max(0, tx) })
    }
  }
  return [...best.values()]
}

/**
 * Windows `Get-NetAdapterStatistics` as CSV:
 * `Name,InterfaceDescription,ReceivedBytes,SentBytes,…` (a BOM is tolerated).
 */
export function parseNetAdapterStatisticsCsv(text: string): IfaceCounters[] {
  const out: IfaceCounters[] = []
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() !== '')
  if (lines.length === 0) return out
  const header = splitCsv(lines[0]).map((cell) => cell.trim().toLowerCase())
  const nameAt = header.indexOf('name')
  const rxAt = header.indexOf('receivedbytes')
  const txAt = header.indexOf('sentbytes')
  if (nameAt < 0 || rxAt < 0 || txAt < 0) return out
  for (const line of lines.slice(1)) {
    const cells = splitCsv(line)
    const rx = Number(String(cells[rxAt] ?? '').replace(/[^0-9.-]/g, ''))
    const tx = Number(String(cells[txAt] ?? '').replace(/[^0-9.-]/g, ''))
    if (!Number.isFinite(rx) || !Number.isFinite(tx)) continue
    out.push({ name: cells[nameAt] ?? '', rxBytes: Math.max(0, rx), txBytes: Math.max(0, tx) })
  }
  return out
}

function splitCsv(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"'
          i++
        } else quoted = false
      } else current += ch
      continue
    }
    if (ch === '"') quoted = true
    else if (ch === ',') {
      cells.push(current)
      current = ''
    } else current += ch
  }
  cells.push(current)
  return cells
}

/** Sum every counted interface of one reading. */
export function sumInterfaces(list: IfaceCounters[]): TrafficTotals {
  let down = 0
  let up = 0
  for (const iface of list) {
    if (!isCountedInterface(iface.name)) continue
    down += iface.rxBytes
    up += iface.txBytes
  }
  return { upBytes: up, downBytes: down }
}

/**
 * Difference between two readings, per interface. A counter that shrank (a
 * reset, a re-dialled adapter) or an interface that vanished contributes
 * zero — never a negative jump that would erase real usage.
 */
export function countersDelta(before: IfaceCounters[], after: IfaceCounters[]): TrafficTotals {
  const previous = new Map(before.filter((i) => isCountedInterface(i.name)).map((i) => [i.name, i]))
  let up = 0
  let down = 0
  for (const iface of after) {
    if (!isCountedInterface(iface.name)) continue
    const old = previous.get(iface.name)
    if (!old) continue
    up += Math.max(0, iface.txBytes - old.txBytes)
    down += Math.max(0, iface.rxBytes - old.rxBytes)
  }
  return { upBytes: up, downBytes: down }
}

/** Bytes/second over `ms`, rounded — used for the live rate readout. */
export function bytesPerSecond(deltaBytes: number, ms: number): number {
  if (!(ms > 0) || !Number.isFinite(deltaBytes) || deltaBytes <= 0) return 0
  return Math.round((deltaBytes / ms) * 1000)
}
