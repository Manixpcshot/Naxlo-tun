/**
 * Guardian — Mozilla VPN's control plane.
 *
 * An OAuth access token is not what Fastly accepts. It is traded here for a *proxy pass*:
 * a signed JWT, valid for a few minutes, carried as `Proxy-Authorization: Bearer` on every
 * CONNECT. Because it expires so quickly, this module reports both the pass and the exact
 * window it is trusted for, and the caller renews before that window closes.
 *
 * The same endpoint also answers how much of the account's 50 GB monthly allowance is left
 * (`X-Quota-*` headers), which is what drives the multi-account failover.
 */

import {
  GUARDIAN_ORIGIN,
  anchorPassClaims,
  guardianErrorKind,
  parsePassClaims,
  parseQuotaHeaders,
  type GuardianErrorKind,
  type ProxyPassClaims,
  type QuotaUsage
} from '../../../shared/fpn'
import { jsonNumber, jsonString, jsonRequest } from './http'

/** Guardian endpoints used here. */
const TOKEN_PATH = '/api/v1/fpn/token'
const STATUS_PATH = '/api/v1/fpn/status'
const ACTIVATE_PATH = '/api/v1/fpn/activate'

/** A Guardian failure, classified so the caller can react instead of guessing. */
export class GuardianError extends Error {
  readonly kind: GuardianErrorKind
  readonly status: number
  /** Present on 429: how long to wait before the allowance refills. */
  readonly retryAfterMs?: number
  constructor(kind: GuardianErrorKind, status: number, message?: string, retryAfterMs?: number) {
    super(message ?? `Guardian returned ${status}`)
    this.name = 'GuardianError'
    this.kind = kind
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

/** A proxy pass plus the window it is trusted for. */
export interface ProxyPass {
  /** The raw JWT, sent as the bearer credential. */
  token: string
  claims: ProxyPassClaims
  /** Epoch ms from which the pass is considered usable. */
  validFromMs: number
  /** Epoch ms after which a replacement must already be in hand. */
  expiresAtMs: number
  /** The pass's own claimed lifetime, used to re-anchor a drifted clock. */
  lifetimeMs: number
  /** True when the local clock disagreed with the issuer and was overridden. */
  anchored: boolean
  /** When Naxlo received it. */
  receivedAtMs: number
}

/** Headers every Guardian call carries. */
function guardianHeaders(accessToken: string, contentType = false): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Cache-Control': 'max-age=0'
  }
  if (contentType) headers['Content-Type'] = 'application/json'
  return headers
}

/** Fetches a fresh proxy pass. Throws a classified `GuardianError` on any bad status. */
export async function fetchProxyPass(accessToken: string): Promise<ProxyPass> {
  const response = await jsonRequest(GUARDIAN_ORIGIN + TOKEN_PATH, {
    headers: guardianHeaders(accessToken, true)
  })
  if (!response.ok) throw fromResponse(response.status, response.headers, response.json)

  const token = jsonString(response.json, 'token') ?? ''
  if (!token) throw new GuardianError('bad-response', response.status, 'Guardian returned no proxy pass')
  const claims = parsePassClaims(token)
  if (!claims) throw new GuardianError('bad-response', response.status, 'Proxy pass is not a readable JWT')
  if (typeof claims.exp !== 'number' || claims.exp <= 0) {
    throw new GuardianError('bad-response', response.status, 'Proxy pass carries no expiry claim')
  }

  const receivedAtMs = Date.now()
  const window = anchorPassClaims(claims, receivedAtMs)
  return {
    token,
    claims,
    validFromMs: window.validFromMs,
    expiresAtMs: window.expiresAtMs,
    lifetimeMs: window.lifetimeMs,
    anchored: window.anchored,
    receivedAtMs
  }
}

/**
 * Reads the account's usage without consuming anything.
 *
 * A HEAD request keeps the pass itself out of the response body; some deployments answer
 * HEAD without the quota headers, so a GET is the fallback. Even a 429 — a spent
 * allowance — carries valid usage headers, so those are returned alongside the error
 * instead of being thrown away.
 */
export async function fetchUsage(accessToken: string): Promise<QuotaUsage | null> {
  const head = await jsonRequest(GUARDIAN_ORIGIN + TOKEN_PATH, {
    method: 'HEAD',
    headers: guardianHeaders(accessToken)
  })
  const usage = parseQuotaHeaders((name) => head.headers.get(name), Date.now())
  if (usage) return usage

  const get = await jsonRequest(GUARDIAN_ORIGIN + TOKEN_PATH, { headers: guardianHeaders(accessToken) })
  return parseQuotaHeaders((name) => get.headers.get(name), Date.now())
}

/** Whether the account is entitled to the proxy product at all. */
export async function fetchEntitlement(accessToken: string): Promise<boolean | null> {
  const response = await jsonRequest(GUARDIAN_ORIGIN + STATUS_PATH, {
    headers: guardianHeaders(accessToken)
  })
  if (!response.ok) return null
  // The shape has varied; accept a top-level boolean or the nested proxy object.
  const proxy = response.json.proxy
  if (proxy && typeof proxy === 'object') {
    const nested = proxy as Record<string, unknown>
    if (typeof nested.enabled === 'boolean') return nested.enabled
    if (typeof nested.active === 'boolean') return nested.active
  }
  if (typeof response.json.proxy_enabled === 'boolean') return response.json.proxy_enabled
  if (typeof response.json.active === 'boolean') return response.json.active
  return null
}

/**
 * Turns the proxy product on for an account that has never used it.
 *
 * Guardian answers 403 (`not-entitled`) until this has been called once; it is idempotent
 * and free, so it is retried whenever that 403 appears rather than surfaced as an error.
 */
export async function activate(accessToken: string): Promise<boolean> {
  const response = await jsonRequest(GUARDIAN_ORIGIN + ACTIVATE_PATH, {
    method: 'POST',
    headers: guardianHeaders(accessToken, true)
  })
  return response.ok
}

/** Reads `Retry-After` (seconds or an HTTP date) into milliseconds. */
export function retryAfterMs(headers: Headers, nowMs: number): number | undefined {
  const raw = headers.get('retry-after')
  if (!raw) return undefined
  const seconds = Number(raw.trim())
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000)
  const date = Date.parse(raw.trim())
  if (Number.isFinite(date)) return Math.max(0, date - nowMs)
  return undefined
}

function fromResponse(status: number, headers: Headers, json: Record<string, unknown>): GuardianError {
  const kind = guardianErrorKind(status)
  const message = jsonString(json, 'message') ?? undefined
  return new GuardianError(kind, status, message, retryAfterMs(headers, Date.now()))
}

/** Remaining lifetime of a pass, floored at zero. */
export function passLifetimeLeftMs(pass: ProxyPass, nowMs = Date.now()): number {
  return Math.max(0, pass.expiresAtMs - nowMs)
}

/** Epoch ms of the allowance reset as a readable number; null when unknown. */
export function quotaResetDelayMs(usage: QuotaUsage | null, nowMs = Date.now()): number | null {
  if (!usage || usage.resetAtMs === null) return null
  return Math.max(0, usage.resetAtMs - nowMs)
}

/** Bytes still available on this account, or null when unlimited/unknown. */
export function quotaBytesLeft(usage: QuotaUsage | null): number | null {
  if (!usage) return null
  if (usage.unlimited) return null
  return usage.remainingBytes
}

/** `Retry-After`-aware wait before the next attempt after a 429. */
export function quotaWaitMs(error: GuardianError, usage: QuotaUsage | null, nowMs = Date.now()): number {
  if (error.retryAfterMs && error.retryAfterMs > 0) return error.retryAfterMs
  const reset = quotaResetDelayMs(usage, nowMs)
  // Never sleep longer than six hours: a stale reset header must not wedge the app.
  const cap = 6 * 60 * 60 * 1000
  return Math.min(cap, reset ?? 15 * 60 * 1000)
}

/** Convenience for logging a pass without leaking it. */
export function describePass(pass: ProxyPass): string {
  const sub = typeof pass.claims.sub === 'string' ? pass.claims.sub.slice(0, 8) : 'unknown'
  const left = Math.round(passLifetimeLeftMs(pass) / 1000)
  return `pass sub=${sub} lifetime=${Math.round(pass.lifetimeMs / 1000)}s left=${left}s anchored=${pass.anchored}`
}

/** Reads a numeric field from a Guardian body, for callers inspecting raw responses. */
export function guardianNumber(json: Record<string, unknown>, key: string): number | null {
  return jsonNumber(json, key)
}
