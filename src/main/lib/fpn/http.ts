/**
 * HTTP plumbing shared by every Mozilla endpoint.
 *
 * Two details matter more than they look. The User-Agent has to be a desktop Firefox:
 * the account API and Fastly both reject obvious third-party clients. And
 * `Accept-Encoding` must be `identity` — a gzip-capable client gets HTTP 406 on the
 * HTTP/1.1 OAuth path, which reads like an authentication failure but is not one.
 */

import { firefoxUserAgent } from '../../../shared/fpn'
import { getSettings } from '../settings'
import type { LString } from '../../../shared/i18n'
import { L } from '../../../shared/i18n'

/** Request timeout for control-plane calls; the data plane has its own. */
export const CONTROL_TIMEOUT_MS = 15_000

/** Headers every Mozilla request carries. */
export function firefoxHeaders(platform: NodeJS.Platform = process.platform): Record<string, string> {
  const mapped = platform === 'darwin' ? 'macos' : platform === 'linux' ? 'linux' : 'windows'
  return {
    'User-Agent': firefoxUserAgent(currentFirefoxVersion(), mapped),
    Accept: '*/*',
    'Accept-Language': 'en-US, en',
    // Identity encoding only: compressed responses trip the anti-abuse challenge.
    'Accept-Encoding': 'identity',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache'
  }
}

/** Extra headers for OAuth-shaped JSON calls, mirroring a browser fetch. */
export function oauthJsonHeaders(): Record<string, string> {
  return {
    Accept: 'application/json;q=0.9,*/*;q=0.2',
    'Content-Type': 'application/json; charset=utf-8',
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'no-cors',
    'Sec-Fetch-Site': 'none',
    Priority: 'u=4'
  }
}

let firefoxVersion = '158.0'
let firefoxVersionFetchedAt = 0

/** The Firefox version currently impersonated. */
export function currentFirefoxVersion(): string {
  return firefoxVersion
}

/** Adopts a newer version discovered from product-details. */
export function setFirefoxVersion(version: string | null): boolean {
  if (!version || !/^\d/.test(version.trim())) return false
  firefoxVersion = version.trim()
  firefoxVersionFetchedAt = Date.now()
  return true
}

/** Epoch ms of the last accepted version, so callers can pace refreshes. */
export function firefoxVersionAgeMs(): number {
  return firefoxVersionFetchedAt ? Date.now() - firefoxVersionFetchedAt : Number.POSITIVE_INFINITY
}

/** Reads the currently configured transport preference. */
export function configuredTransport(): 'h1' | 'h2' {
  const value = getSettings().fpnTransport
  return value === 'h1' ? 'h1' : 'h2'
}

export interface JsonRequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  timeoutMs?: number
  /** Sent as-is when a string; JSON-encoded otherwise. */
  rawBody?: string
  /** Caller-driven cancellation. */
  signal?: AbortSignal
}

export interface JsonResponse {
  status: number
  ok: boolean
  json: Record<string, unknown>
  headers: Headers
  text: string
}

/**
 * Performs a JSON request against a Mozilla endpoint.
 *
 * Never throws on an HTTP error status: the caller decides what a 401 or a 429 means.
 * Only a transport failure rejects, and its message is generic on purpose — a proxy error
 * can embed a URL carrying a secret query string, which must not reach a log or a toast.
 */
export async function jsonRequest(url: string, options: JsonRequestOptions = {}): Promise<JsonResponse> {
  const method = options.method ?? 'GET'
  const bodyText = options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body))
  const headers: Record<string, string> = { ...firefoxHeaders(), ...options.headers }
  if (bodyText !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json; charset=utf-8'

  let response: Response
  try {
    response = await fetch(url, {
      method,
      headers,
      body: bodyText,
      redirect: 'follow',
      signal: combineSignals(options.signal, options.timeoutMs ?? CONTROL_TIMEOUT_MS)
    })
  } catch (error) {
    throw describeTransportError(error)
  }

  const text = await safeText(response)
  let json: Record<string, unknown> = {}
  if (text) {
    try {
      const parsed = JSON.parse(text) as unknown
      if (parsed && typeof parsed === 'object') json = parsed as Record<string, unknown>
    } catch {
      // A non-JSON body (a challenge page, an HTML error) is reported through `status`.
    }
  }
  return { status: response.status, ok: response.ok, json, headers: response.headers, text }
}

/** Merges a caller's signal with the per-request timeout. */
function combineSignals(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  if (!signal) return timeout
  return AbortSignal.any([signal, timeout])
}

async function safeText(response: Response): Promise<string> {
  try {
    // Cap the body: a challenge page can be large and is never useful in full.
    const text = await response.text()
    return text.length > 64 * 1024 ? text.slice(0, 64 * 1024) : text
  } catch {
    return ''
  }
}

/** A transport failure, described without echoing the URL or its query string. */
export class NetworkError extends Error {
  readonly kind: 'timeout' | 'dns' | 'refused' | 'tls' | 'other'
  constructor(kind: NetworkError['kind'], message?: string) {
    super(message ?? transportMessage(kind))
    this.name = 'NetworkError'
    this.kind = kind
  }
}

function transportMessage(kind: NetworkError['kind']): string {
  switch (kind) {
    case 'timeout':
      return 'Request timed out'
    case 'dns':
      return 'Could not resolve the host name'
    case 'refused':
      return 'Connection refused'
    case 'tls':
      return 'TLS handshake failed'
    default:
      return 'Network request failed'
  }
}

function describeTransportError(error: unknown): NetworkError {
  const raw = error instanceof Error ? `${error.name} ${error.message}` : String(error)
  const lower = raw.toLowerCase()
  if (lower.includes('timeout') || lower.includes('aborted')) return new NetworkError('timeout')
  if (lower.includes('getaddrinfo') || lower.includes('enotfound') || lower.includes('dns')) return new NetworkError('dns')
  if (lower.includes('econnrefused') || lower.includes('refused')) return new NetworkError('refused')
  if (lower.includes('tls') || lower.includes('ssl') || lower.includes('certificate')) return new NetworkError('tls')
  return new NetworkError('other')
}

/** Reads a numeric field from a parsed JSON object, tolerating string encodings. */
export function jsonNumber(json: Record<string, unknown>, key: string): number | null {
  const value = json[key]
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

/** Reads a string field, tolerating numbers. */
export function jsonString(json: Record<string, unknown>, key: string): string | null {
  const value = json[key]
  if (typeof value === 'string' && value.length > 0) return value
  if (typeof value === 'number') return String(value)
  return null
}

/** A user-facing message for a transport error, in both languages. */
export function networkErrorMessage(error: unknown): LString {
  if (error instanceof NetworkError) {
    switch (error.kind) {
      case 'timeout':
        return L('زمان درخواست تمام شد', 'The request timed out', 'İstek zaman aşımına uğradı')
      case 'dns':
        return L('نام سرور پیدا نشد', 'Could not resolve the host name', 'Sunucu adı çözümlenemedi')
      case 'refused':
        return L('اتصال رد شد', 'Connection refused', 'Bağlantı reddedildi')
      case 'tls':
        return L('خطا در برقراری اتصال امن', 'TLS handshake failed', 'TLS el sıkışması başarısız')
      default:
        return L('خطای شبکه', 'Network request failed', 'Ağ isteği başarısız')
    }
  }
  return L('خطای شبکه', 'Network request failed', 'Ağ isteği başarısız')
}
