/**
 * Xray's `StatsService` over plain HTTP/2 (gRPC) — no dependencies.
 *
 * The core exposes its counters only through gRPC, and adding a gRPC stack to
 * an Electron app that ships without a bundler-friendly native module is not
 * worth it: `QueryStats` needs one POST, one length-prefixed protobuf and one
 * response frame, all of which Node's built-in `http2` can do. The codec lives
 * in `src/shared/traffic.ts` where the smoke tests pin its wire format.
 *
 * Everything here fails closed: any error, timeout or non-zero `grpc-status`
 * returns null, and the caller falls back to interface counters. A traffic
 * readout must never be the reason a tunnel looks broken.
 */
import http2 from 'node:http2'
import {
  createGrpcDeframer,
  decodeStatList,
  encodeQueryStatsRequest,
  frameGrpcMessage,
  sumInboundCounters,
  type StatCounter,
  type TrafficTotals
} from '../../shared/traffic'

const QUERY_STATS_PATH = '/v2ray.core.app.stats.command.StatsService/QueryStats'
const DEFAULT_TIMEOUT_MS = 1500

/**
 * Every counter the core knows. An empty request means "the whole table",
 * which is what we want: the tags we created are summed client-side, so a
 * renamed inbound degrades to `null` instead of a silent zero.
 */
export function queryCoreCounters(port: number, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<StatCounter[] | null> {
  return new Promise((resolve) => {
    if (!(port > 0)) {
      resolve(null)
      return
    }
    let settled = false
    let client: http2.ClientHttp2Session | null = null
    const finish = (value: StatCounter[] | null): void => {
      if (settled) return
      settled = true
      if (client) {
        try {
          client.destroy()
        } catch {
          /* destroying an already-dead session is fine */
        }
      }
      resolve(value)
    }

    try {
      // h2c with prior knowledge — exactly how every gRPC client connects to
      // a plaintext local API.
      client = http2.connect(`http://127.0.0.1:${port}`)
    } catch {
      finish(null)
      return
    }
    client.on('error', () => finish(null))

    let request: http2.ClientHttp2Stream
    try {
      request = client.request({
        ':method': 'POST',
        ':scheme': 'http',
        ':path': QUERY_STATS_PATH,
        'content-type': 'application/grpc',
        te: 'trailers',
        'grpc-timeout': `${timeoutMs}m`
      })
    } catch {
      finish(null)
      return
    }

    const deframer = createGrpcDeframer()
    const payloads: Uint8Array[] = []
    let grpcStatus: number | null = null
    let httpStatus = 0

    request.setTimeout(timeoutMs, () => {
      request.close()
      finish(null)
    })
    request.on('response', (headers) => {
      const status = Number(headers[':status'])
      httpStatus = Number.isFinite(status) ? status : 0
    })
    request.on('data', (chunk: Buffer) => {
      for (const message of deframer.push(new Uint8Array(chunk))) payloads.push(message)
    })
    request.on('trailers', (headers) => {
      const raw = headers['grpc-status']
      const status = Number(Array.isArray(raw) ? raw[0] : raw)
      grpcStatus = Number.isFinite(status) ? status : null
    })
    request.on('error', () => finish(null))
    request.on('end', () => {
      if (httpStatus !== 200) {
        finish(null)
        return
      }
      if (grpcStatus !== null && grpcStatus !== 0) {
        finish(null)
        return
      }
      const counters: StatCounter[] = []
      for (const payload of payloads) counters.push(...decodeStatList(payload))
      finish(counters)
    })

    request.end(Buffer.from(frameGrpcMessage(encodeQueryStatsRequest(false))))
  })
}

/**
 * Upload/download bytes of this session as the core counts them: the sum of
 * our own inbounds (`naxlo-socks`, `naxlo-http`, `naxlo-tun`). On an inbound,
 * uplink is what local apps handed to Xray — the user's upload.
 */
export async function queryCoreTraffic(
  port: number,
  inboundTags: string[],
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<TrafficTotals | null> {
  const counters = await queryCoreCounters(port, timeoutMs)
  if (!counters) return null
  return sumInboundCounters(counters, inboundTags)
}
