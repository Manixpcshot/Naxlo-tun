/**
 * Mozilla VPN (Firefox Private Network) — the protocol half that is pure data.
 *
 * A Firefox Account holder gets a WireGuard-free "proxy" product: sign in, trade the
 * session for an OAuth token, trade that for a short-lived Guardian *proxy pass*
 * (a signed JWT), then open HTTPS `CONNECT` tunnels to Fastly-hosted egress servers
 * with that pass as a bearer credential. This module owns everything about that flow
 * which is pure computation — key derivation labels, HAWK string layout, JWT claim
 * anchoring, quota arithmetic, the Remote Settings server tree, the SOCKS5 framing the
 * local bridge speaks, and the account-failover policy — so both the Electron main
 * process and the Rust client can mirror it and the test suite can pin it.
 *
 * Nothing here touches the network or Node: `src/main/lib/fpn/*` performs the crypto and
 * HTTP, and the renderer only imports this file for types, constants and labels.
 *
 * Independent TypeScript implementation of the public protocols (FxA, HAWK RFC draft,
 * Guardian REST, Mozilla Remote Settings, SOCKS5 RFC 1928). No upstream source copied.
 */

/* ------------------------------------------------------------------ endpoints */

/** Firefox Accounts REST API. */
export const FXA_ORIGIN = 'https://api.accounts.firefox.com'
/** FxA's OAuth token endpoint (separate host from the account API). */
export const FXA_OAUTH_ORIGIN = 'https://oauth.accounts.firefox.com'
/** Sign-in page used by the embedded-browser flow. */
export const FXA_SIGNIN_URL = 'https://accounts.firefox.com/?context=fx_desktop_v3&service=sync'
/** Guardian — the Mozilla VPN control plane. */
export const GUARDIAN_ORIGIN = 'https://vpn.mozilla.org'
/** Remote Settings collection describing the egress fleet. */
export const SERVERLIST_URL =
  'https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/vpn-serverlist/records'
/** Mozilla's product-details feed, used to keep the impersonated Firefox version current. */
export const FIREFOX_VERSIONS_URL = 'https://product-details.mozilla.org/1.0/firefox_versions.json'

/**
 * Firefox for desktop's own OAuth client id. Mozilla's proxy product is reached with
 * this id — a separate client registration would not be granted the VPN scope.
 */
export const FXA_CLIENT_ID = '5882386c6d801776'
export const FXA_SCOPE = 'profile https://identity.mozilla.com/apps/vpn'

/** Device name registered against the account, so it shows up in "Devices and apps". */
export const FXA_DEVICE_NAME = "Firefox's built-in VPN"
export const FXA_DEVICE_TYPE = 'desktop'

/* ------------------------------------------------------------- key derivation */

/** FxA's protocol namespace: every salt and HKDF info string is prefixed with it. */
export const PICL_PREFIX = 'identity.mozilla.com/picl/v1/'
export const PBKDF2_ROUNDS = 1000
export const PBKDF2_LENGTH = 32
export const HKDF_LENGTH = 32
/** HAWK credentials are cut from a 96-byte HKDF expansion: id(32) ‖ key(32) ‖ unused. */
export const HAWK_DERIVE_LENGTH = 96
export const HAWK_ID_LENGTH = 32
export const HAWK_KEY_OFFSET = 32

/** The PBKDF2 salt for the "quick stretch" of the account password. */
export function quickStretchSalt(email: string): string {
  return PICL_PREFIX + 'quickStretch:' + email
}

/** HKDF info turning the quick-stretched password into `authPW`. */
export function authPwInfo(): string {
  return PICL_PREFIX + 'authPW'
}

/** HKDF info turning a session/key-fetch token into HAWK credentials. */
export function hawkContextInfo(context: string): string {
  return PICL_PREFIX + context
}

/* ------------------------------------------------------------------- HAWK */

/**
 * Normalised string the HAWK MAC covers. Field order and the trailing blank line are
 * part of the scheme — a single wrong `\n` and every request 401s.
 */
export function hawkNormalisedString(parts: {
  ts: number
  nonce: string
  method: string
  resource: string
  host: string
  port: number
  hash: string
  ext?: string
}): string {
  return [
    'hawk.1.header',
    String(parts.ts),
    parts.nonce,
    parts.method.toUpperCase(),
    parts.resource,
    parts.host.toLowerCase(),
    String(parts.port),
    parts.hash,
    parts.ext ?? '',
    ''
  ].join('\n')
}

/** `ext` value the FxA API expects; it authenticates the key-fetch certificate. */
export function hawkExt(certHex: string, keyPublicKeyHex: string): string {
  return '{"certificate":"' + certHex + '","publicKey":"' + keyPublicKeyHex + '"}'
}

/** Splits `https://host:port/path?query` into the pieces HAWK signs. */
export function hawkUrlParts(url: string): { host: string; port: number; resource: string } {
  const schemeEnd = url.indexOf('://')
  const rest = schemeEnd >= 0 ? url.slice(schemeEnd + 3) : url
  const scheme = (schemeEnd >= 0 ? url.slice(0, schemeEnd) : 'https').toLowerCase()
  const slash = rest.indexOf('/')
  const authority = slash >= 0 ? rest.slice(0, slash) : rest
  const resource = slash >= 0 ? rest.slice(slash) : '/'
  const colon = authority.lastIndexOf(':')
  const host = colon > 0 ? authority.slice(0, colon) : authority
  const explicitPort = colon > 0 ? Number(authority.slice(colon + 1)) : NaN
  const port = Number.isFinite(explicitPort) && explicitPort > 0 ? explicitPort : scheme === 'http' ? 80 : 443
  return { host, port, resource }
}

/** Renders a signed `Authorization` header value. Attribute order is fixed by the spec. */
export function hawkHeader(fields: {
  id: string
  ts: number
  nonce: string
  mac: string
  hash?: string
  ext?: string
}): string {
  const parts = [
    'id="' + fields.id + '"',
    'ts="' + String(fields.ts) + '"',
    'nonce="' + fields.nonce + '"',
    'hash="' + (fields.hash ?? '') + '"',
    'mac="' + fields.mac + '"'
  ]
  if (fields.ext) parts.push('ext="' + fields.ext + '"')
  return 'Hawk ' + parts.join(', ')
}

/* ------------------------------------------------------------- FxA responses */

/** `errno` values the login path must react to instead of just failing. */
export const FXA_ERRNO = {
  /** Unknown account / bad credentials. */
  unknownAccount: 102,
  /** A plain (non-HAWK) login is required — retry the same call without the signature. */
  plainLoginRequired: 107,
  /** The session token is no longer valid. */
  invalidToken: 108,
  /** Verification code was wrong; try again. */
  invalidVerificationCode: 104,
  /** The request was rejected by the anti-abuse challenge. */
  requestBlocked: 125,
  /** The email case differs from the stored one; retry with the server's spelling. */
  incorrectEmailCase: 120,
  /** A CAPTCHA must be solved. */
  verificationRequired: 138
} as const

/** Human-meaningful login outcomes, so the UI can ask for exactly what is missing. */
export type FxaStep =
  | 'signed-in'
  | 'need-email-code'
  | 'need-totp'
  | 'need-email-link'
  | 'need-unblock-code'
  | 'need-captcha'
  | 'failed'

/** What a successful `/account/login` returns. */
export interface FxaLoginResponse {
  uid?: string
  sessionToken?: string
  keyFetchToken?: string
  verified?: boolean
  /** Present when the account demands a second factor. */
  verificationMethod?: string
  verificationReason?: string
  errno?: number
  message?: string
}

/** Maps a login response onto the next UI step. `errno` is only consulted on failure. */
export function fxaStepOf(res: FxaLoginResponse, hasSessionToken: boolean): FxaStep {
  if (!hasSessionToken || !res.sessionToken) {
    if (res.errno === FXA_ERRNO.requestBlocked) return 'need-unblock-code'
    if (res.errno === FXA_ERRNO.verificationRequired) return 'need-captcha'
    return 'failed'
  }
  if (res.verified) return 'signed-in'
  const method = (res.verificationMethod ?? '').toLowerCase()
  if (method === 'totp-2fa') return 'need-totp'
  if (method === 'recovery-code') return 'need-totp'
  if (method === 'email-captcha') return 'need-captcha'
  if (method === 'email') return 'need-email-code'
  // No explicit method: an email link or code is the default second step.
  return 'need-email-link'
}

/** A recovery-email status poll, used to notice a clicked confirmation link. */
export interface FxaEmailStatus {
  email?: string
  verified?: boolean
}

/** Normalises a user-typed second-factor code: FxA compares upper-cased values. */
export function normaliseCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, '')
}

/** `true` for the shape of a 6-digit TOTP code, with optional spaces. */
export function isTotpCode(code: string): boolean {
  return /^[0-9]{6}$/.test(code.replace(/[\s-]/g, ''))
}

/* ------------------------------------------------------------- Guardian */

/** Claims of the proxy-pass JWT. `aud` arrives as a string *or* an array. */
export interface ProxyPassClaims {
  sub?: string
  aud?: string | string[]
  iat?: number
  nbf?: number
  exp?: number
  iss?: string
}

/** How long a freshly received pass is trusted for, independent of the local clock. */
export const PASS_CLAIM_TOLERANCE_MS = 60_000
/** Renew this long before the pass dies; a renewal round-trip must fit inside it. */
export const PASS_RENEW_MARGIN_MS = 2 * 60_000
/** Never hammer the endpoint: two renewals are at least this far apart. */
export const PASS_RENEW_MIN_GAP_MS = 10_000

/**
 * Decodes the middle JWT segment. Payloads use unpadded base64url, and stray padding is
 * tolerated because some encoders add it. No signature check: the pass is consumed by
 * Fastly, and refusing to use a pass we cannot verify locally is worse than trusting it.
 */
export function parsePassClaims(token: string): ProxyPassClaims | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const payload = parts[1].replace(/=+$/, '')
  let json: string
  try {
    json = base64UrlDecode(payload)
  } catch {
    return null
  }
  try {
    const parsed = JSON.parse(json) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    return parsed as ProxyPassClaims
  } catch {
    return null
  }
}

/** Claim start time: `nbf` wins, `iat` is the fallback, neither means "unknown". */
export function claimStartTimeSeconds(claims: ProxyPassClaims): number | null {
  if (typeof claims.nbf === 'number' && claims.nbf > 0) return claims.nbf
  if (typeof claims.iat === 'number' && claims.iat > 0) return claims.iat
  return null
}

/**
 * Anchors a pass to the moment it was received.
 *
 * Mozilla's issuer signs claims with a clock that can sit minutes off the client's
 * (upstream bug 2054514), which made a perfectly fresh pass look expired — or an old one
 * look valid. The fix is to trust the pass for its *claimed lifetime* starting now, while
 * never extending past the signed expiry.
 */
export function anchorPassClaims(
  claims: ProxyPassClaims,
  receivedAtMs: number
): { validFromMs: number; expiresAtMs: number; lifetimeMs: number; anchored: boolean } {
  const expMs = typeof claims.exp === 'number' && claims.exp > 0 ? claims.exp * 1000 : 0
  const start = claimStartTimeSeconds(claims)
  if (!expMs || start === null) {
    return { validFromMs: receivedAtMs, expiresAtMs: expMs, lifetimeMs: 0, anchored: false }
  }
  const startMs = start * 1000
  if (expMs <= startMs) return { validFromMs: receivedAtMs, expiresAtMs: expMs, lifetimeMs: 0, anchored: false }
  const lifetimeMs = expMs - startMs
  const offset = receivedAtMs - startMs
  if (Math.abs(offset) <= PASS_CLAIM_TOLERANCE_MS) {
    return { validFromMs: startMs, expiresAtMs: expMs, lifetimeMs, anchored: false }
  }
  // Drifted: re-anchor to receipt, but clamp to the signed expiry so we never over-trust.
  const anchored = receivedAtMs + lifetimeMs
  return { validFromMs: receivedAtMs, expiresAtMs: Math.min(anchored, expMs), lifetimeMs, anchored: true }
}

/** When to ask Guardian for a replacement pass. */
export function passRenewAtMs(window: { validFromMs: number; expiresAtMs: number }, nowMs: number): number {
  const target = window.expiresAtMs - PASS_RENEW_MARGIN_MS
  // A renewal must not run in a tight loop when the expiry is already behind us.
  return Math.max(target, window.validFromMs + PASS_RENEW_MIN_GAP_MS, nowMs)
}

/** Guardian HTTP failures that mean something specific to the caller. */
export type GuardianErrorKind = 'token-invalid' | 'not-entitled' | 'quota-exceeded' | 'region-blocked' | 'transient' | 'bad-response'

/** Classifies a Guardian status code. */
export function guardianErrorKind(status: number): GuardianErrorKind {
  if (status === 401) return 'token-invalid'
  if (status === 403) return 'not-entitled'
  if (status === 429) return 'quota-exceeded'
  if (status === 451) return 'region-blocked'
  if (status >= 500 && status <= 599) return 'transient'
  return 'bad-response'
}

/** Monthly allowance, in bytes, of one Firefox Account. */
export const QUOTA_TOTAL_BYTES = 50 * 1024 * 1024 * 1024

export interface QuotaUsage {
  unlimited: boolean
  limitBytes: number
  remainingBytes: number
  /** Epoch ms of the reset instant; null when the server did not say. */
  resetAtMs: number | null
}

/** Header names, lower-cased as fetch/Node report them. */
export const QUOTA_HEADER_UNLIMITED = 'x-quota-unlimited'
export const QUOTA_HEADER_LIMIT = 'x-quota-limit'
export const QUOTA_HEADER_REMAINING = 'x-quota-remaining'
export const QUOTA_HEADER_RESET = 'x-quota-reset'

/**
 * Reads the usage headers.
 *
 * `X-Quota-Unlimited: true` alone is enough (some accounts have no cap). Otherwise all
 * three numeric headers must be present, parse as non-negative integers, and be
 * self-consistent — a partial set is ignored rather than half-trusted.
 */
export function parseQuotaHeaders(header: (name: string) => string | null, nowMs: number): QuotaUsage | null {
  const unlimitedRaw = (header(QUOTA_HEADER_UNLIMITED) ?? '').trim().toLowerCase()
  if (unlimitedRaw === 'true' || unlimitedRaw === '1') {
    return { unlimited: true, limitBytes: 0, remainingBytes: 0, resetAtMs: null }
  }
  const limitRaw = header(QUOTA_HEADER_LIMIT)
  const remainingRaw = header(QUOTA_HEADER_REMAINING)
  const resetRaw = header(QUOTA_HEADER_RESET)
  if (!limitRaw || !remainingRaw || !resetRaw) return null
  const limitBytes = Number(limitRaw.trim())
  const remainingBytes = Number(remainingRaw.trim())
  if (!Number.isInteger(limitBytes) || limitBytes < 0) return null
  if (!Number.isInteger(remainingBytes) || remainingBytes < 0) return null
  if (remainingBytes > limitBytes) return null
  const resetAtMs = parseQuotaReset(resetRaw.trim(), nowMs)
  if (resetAtMs === null) return null
  return { unlimited: false, limitBytes, remainingBytes, resetAtMs }
}

/** The reset header is either an RFC 3339 timestamp or unix seconds. */
export function parseQuotaReset(value: string, _nowMs: number): number | null {
  if (!value) return null
  const asNumber = Number(value)
  if (Number.isFinite(asNumber) && asNumber > 0) {
    // Heuristic: unix seconds sit near 1e9, milliseconds near 1e12.
    return asNumber > 1e11 ? Math.round(asNumber) : Math.round(asNumber * 1000)
  }
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** `true` once the allowance is spent and the account cannot carry traffic. */
export function quotaExhausted(usage: QuotaUsage | null): boolean {
  if (!usage) return false
  return !usage.unlimited && usage.remainingBytes <= 0
}

/** Share of the allowance already consumed, 0…1; 0 when unlimited or unknown. */
export function quotaUsedFraction(usage: QuotaUsage | null): number {
  if (!usage || usage.unlimited || usage.limitBytes <= 0) return 0
  const used = usage.limitBytes - usage.remainingBytes
  return Math.min(1, Math.max(0, used / usage.limitBytes))
}

/* --------------------------------------------------------- server list */

/** Remote Settings tree, exactly as Mozilla publishes it. */
export interface FpnProtocolEntry {
  name?: string
  host?: string
  port?: number
  scheme?: string
  /** WireGuard-style template; unused by the CONNECT path. */
  templateString?: string
}

export interface FpnServer {
  hostname?: string
  port?: number
  quarantined?: boolean
  protocols?: FpnProtocolEntry[]
}

export interface FpnCity {
  name?: string
  code?: string
  servers?: FpnServer[]
}

export interface FpnCountry {
  name?: string
  code?: string
  /** JEXL-ish expression gating the country on client version / user country. */
  filter_expression?: string
  locked?: boolean
  cities?: FpnCity[]
}

/** Pseudo-country meaning "the anycast default, whichever edge answers". */
export const RECOMMENDED_CODE = 'REC'
export const DEFAULT_SERVER_PORT = 443
/** Only these TCP destinations may be tunnelled. */
export const ALLOWED_TCP_PORTS = [80, 443, 8080, 8443]

/** A usable CONNECT endpoint, with the location labels the UI shows. */
export interface ConnectCandidate {
  host: string
  port: number
  countryName: string
  countryCode: string
  cityName: string
  cityCode: string
  /** The anycast default — reachable without picking a country. */
  recommended: boolean
}

/**
 * Flattens the tree into CONNECT candidates.
 *
 * Quarantined servers are skipped. A server without a `protocols` array is itself the
 * CONNECT endpoint; otherwise only `name === "connect"` entries with an https (or empty)
 * scheme are usable — masque and plaintext entries are ignored. Ports fall back to the
 * server's own, then to 443.
 */
export function connectCandidates(countries: FpnCountry[]): ConnectCandidate[] {
  const out: ConnectCandidate[] = []
  for (const country of countries ?? []) {
    const code = (country.code ?? '').toUpperCase()
    const countryName = country.name ?? code
    const recommended = code === RECOMMENDED_CODE
    for (const city of country.cities ?? []) {
      const cityCode = (city.code ?? '').toUpperCase()
      const cityName = city.name ?? cityCode
      for (const server of city.servers ?? []) {
        if (server.quarantined) continue
        const hostname = (server.hostname ?? '').trim()
        if (!hostname) continue
        const serverPort = typeof server.port === 'number' && server.port > 0 ? server.port : DEFAULT_SERVER_PORT
        const protocols = server.protocols ?? []
        if (protocols.length === 0) {
          out.push({ host: hostname, port: serverPort, countryName, countryCode: code, cityName, cityCode, recommended })
          continue
        }
        for (const proto of protocols) {
          const name = (proto.name ?? '').trim().toLowerCase()
          if (name !== 'connect') continue
          const scheme = (proto.scheme ?? '').trim().toLowerCase()
          if (scheme && scheme !== 'https') continue
          const host = (proto.host ?? '').trim() || hostname
          const port = typeof proto.port === 'number' && proto.port > 0 ? proto.port : serverPort
          out.push({ host, port, countryName, countryCode: code, cityName, cityCode, recommended })
        }
      }
    }
  }
  return out
}

/** Every candidate of one country/location, falling back to the recommended ones. */
export function candidatesFor(candidates: ConnectCandidate[], country: string): ConnectCandidate[] {
  const key = country.trim().toUpperCase()
  if (!key) return candidates.filter((c) => c.recommended)
  const byCode = candidates.filter((c) => c.countryCode === key)
  if (byCode.length > 0) return byCode
  const byName = candidates.filter((c) => c.countryName.toLowerCase() === key.toLowerCase())
  if (byName.length > 0) return byName
  return []
}

/** Distinct locations in list order — what the country picker and the speed test show. */
export function locationsOf(candidates: ConnectCandidate[]): { code: string; name: string; recommended: boolean }[] {
  const seen = new Set<string>()
  const out: { code: string; name: string; recommended: boolean }[] = []
  for (const c of candidates) {
    if (!c.countryCode || seen.has(c.countryCode)) continue
    seen.add(c.countryCode)
    out.push({ code: c.countryCode, name: c.countryName, recommended: c.recommended })
  }
  return out
}

/** `true` when a destination port is one Fastly will tunnel. */
export function isAllowedPort(port: number): boolean {
  return ALLOWED_TCP_PORTS.includes(port)
}

/* ------------------------------------------------- filter_expression subset */

/** Environment the filter expressions are evaluated against. */
export interface FilterEnv {
  /** Impersonated Firefox version, e.g. "158.0". */
  version: string
  /** ISO-3166 alpha-2 code of the user, upper-cased; empty when unknown. */
  country: string
}

/** Result of evaluating one country's gate. */
export interface FilterVerdict {
  ok: boolean
  reason: string
}

/**
 * Evaluates Mozilla's `filter_expression`.
 *
 * The real grammar is JEXL; in this collection it is only ever a conjunction of
 * `env.version|versionCompare("X") <op> N` and `env.country <op> "XX"` terms. Anything
 * richer — an `||`, a transform we do not know — fails *closed*: dropping a country is
 * safe, while routing a user through one Mozilla disabled for their client is not.
 */
export function evaluateFilterExpression(expression: string | undefined, env: FilterEnv): FilterVerdict {
  const raw = (expression ?? '').trim()
  if (!raw) return { ok: true, reason: '' }
  if (raw.includes('||')) return { ok: false, reason: 'unsupported disjunction' }
  let expr = raw
  while (expr.startsWith('(') && expr.endsWith(')')) expr = expr.slice(1, -1).trim()
  for (const term of expr.split('&&')) {
    const verdict = evaluateFilterTerm(term.trim(), env)
    if (!verdict.ok) return verdict
  }
  return { ok: true, reason: '' }
}

function evaluateFilterTerm(term: string, env: FilterEnv): FilterVerdict {
  if (!term) return { ok: false, reason: 'empty term' }
  const match =
    /^(env\.version\|versionCompare\((".*?"|\d+)\)|env\.country)\s*(==|!=|<=|>=|<|>)\s*(".*?"|-?\d+(?:\.\d+)*)$/.exec(
      term
    )
  if (!match) return { ok: false, reason: 'unsupported term: ' + term }
  const leftIsCountry = match[1] === 'env.country'
  // Group 2 is the version argument's own capture; the operator and value follow it.
  const operator = match[3]
  const rightRaw = match[4]
  if (leftIsCountry) {
    if (operator !== '==' && operator !== '!=') return { ok: false, reason: 'unsupported operator on env.country' }
    const wanted = unquote(rightRaw).trim().toUpperCase()
    const actual = env.country.trim().toUpperCase()
    const equal = actual === wanted
    return operator === '==' ? { ok: equal, reason: '' } : { ok: !equal, reason: '' }
  }
  const compareAgainst = unquote(match[1].replace(/^env\.version\|versionCompare\(/, '').replace(/\)$/, ''))
  const comparison = versionCompare(env.version, compareAgainst)
  const right = Number(rightRaw)
  if (!Number.isFinite(right)) return { ok: false, reason: 'non-numeric comparison value' }
  const ok =
    operator === '<'
      ? comparison < right
      : operator === '<='
        ? comparison <= right
        : operator === '>'
          ? comparison > right
          : operator === '>='
            ? comparison >= right
            : operator === '=='
              ? comparison === right
              : comparison !== right
  return { ok, reason: '' }
}

function unquote(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) return trimmed.slice(1, -1)
  return trimmed
}

/**
 * Firefox/Toolkit version comparison: numeric segments win over alpha ones, `*` beats
 * everything, and `+`/`pre` suffixes rank below the plain release of the same number.
 */
export function versionCompare(a: string, b: string): -1 | 0 | 1 {
  const as = (a ?? '').split('.')
  const bs = (b ?? '').split('.')
  const len = Math.max(as.length, bs.length)
  for (let i = 0; i < len; i++) {
    const c = compareVersionPart(as[i] ?? '', bs[i] ?? '')
    if (c !== 0) return c
  }
  return 0
}

interface VersionPart {
  /** Leading number; `*` maps to the maximum. */
  numA: number
  /** Trailing text before any digits; absent for a plain number. */
  strB?: string
  /** Digits found inside the trailing text. */
  numC?: number
  /** Whatever follows those digits. */
  strD?: string
}

function parseVersionPart(part: string): VersionPart {
  if (!part) return { numA: 0 }
  if (part === '*') return { numA: Number.MAX_SAFE_INTEGER }
  const leading = /^(\d*)(.*)$/.exec(part) ?? ['', '', part]
  let numA = leading[1] ? Number(leading[1]) : 0
  const rest = leading[2] ?? ''
  if (rest.startsWith('+')) return { numA: numA + 1, strB: 'pre' }
  if (!rest) return { numA }
  const idx = rest.search(/[0-9+-]/)
  if (idx < 0) return { numA, strB: rest }
  const strB = idx > 0 ? rest.slice(0, idx) : undefined
  const tail = rest.slice(Math.max(idx, 0))
  const tailMatch = /^([+-]?)(\d*)(.*)$/.exec(tail) ?? ['', '', '', '']
  if (tailMatch[1] === '+') numA += 1
  const numC = tailMatch[2] ? Number(tailMatch[2]) : 0
  const strD = tailMatch[3] || undefined
  return { numA, strB, numC, strD }
}

function compareVersionPart(aRaw: string, bRaw: string): -1 | 0 | 1 {
  const a = parseVersionPart(aRaw)
  const b = parseVersionPart(bRaw)
  if (a.numA !== b.numA) return a.numA < b.numA ? -1 : 1
  const cmpB = compareStrings(a.strB, b.strB)
  if (cmpB !== 0) return cmpB
  const numC = a.numC ?? 0
  const numCb = b.numC ?? 0
  if (numC !== numCb) return numC < numCb ? -1 : 1
  return compareStrings(a.strD, b.strD)
}

/** Absent string ranks below an empty one, which ranks below any text. */
function compareStrings(a: string | undefined, b: string | undefined): -1 | 0 | 1 {
  const av = a ?? ''
  const bv = b ?? ''
  if (av === bv) return 0
  return av < bv ? -1 : 1
}

/** Picks the nightly channel when present, else the release version. */
export function pickFirefoxVersion(versions: Record<string, unknown> | null): string | null {
  if (!versions || typeof versions !== 'object') return null
  for (const key of ['FIREFOX_NIGHTLY', 'LATEST_FIREFOX_VERSION']) {
    const value = versions[key]
    if (typeof value === 'string' && /^\d/.test(value.trim())) return value.trim()
  }
  return null
}

/** Major component of a version string, for the User-Agent. */
export function firefoxMajor(version: string, fallback = '158'): string {
  const match = /^(\d+)/.exec((version ?? '').trim())
  return match ? match[1] : fallback
}

/**
 * The User-Agent the control-plane requests carry.
 *
 * The account API and Fastly both expect a desktop Firefox; anything else is treated as a
 * third-party client and can be rejected outright.
 */
export function firefoxUserAgent(version: string, platform: 'windows' | 'macos' | 'linux' | 'android'): string {
  const major = firefoxMajor(version)
  const os =
    platform === 'macos'
      ? 'Macintosh; Intel Mac OS X 10.15'
      : platform === 'linux'
        ? 'X11; Linux x86_64'
        : 'Windows NT 10.0; Win64; x64'
  return `Mozilla/5.0 (${os}; rv:${major}.0) Gecko/20100101 Firefox/${major}.0`
}

/* ------------------------------------------------------------- SOCKS5 */

/** RFC 1928 constants the local bridge needs. */
export const SOCKS5_VERSION = 0x05
export const SOCKS5_AUTH_NONE = 0x00
export const SOCKS5_AUTH_PASSWORD = 0x02
export const SOCKS5_AUTH_REJECTED = 0xff
export const SOCKS5_CMD_CONNECT = 0x01
export const SOCKS5_ATYP_IPV4 = 0x01
export const SOCKS5_ATYP_DOMAIN = 0x03
export const SOCKS5_ATYP_IPV6 = 0x04
export const SOCKS5_REPLY_GRANTED = 0x00
export const SOCKS5_REPLY_GENERAL_FAILURE = 0x01
export const SOCKS5_REPLY_NOT_ALLOWED = 0x02
export const SOCKS5_REPLY_HOST_UNREACHABLE = 0x04
export const SOCKS5_REPLY_COMMAND_UNSUPPORTED = 0x07
export const SOCKS5_REPLY_ATYP_UNSUPPORTED = 0x08

/** A parsed greeting: the client's offered authentication methods. */
export interface SocksGreeting {
  methods: number[]
  consumed: number
}

/** Reads the greeting, or null when the buffer is still short or not SOCKS5. */
export function parseSocksGreeting(buf: Uint8Array): SocksGreeting | null {
  if (buf.length < 3) return null
  if (buf[0] !== SOCKS5_VERSION) return null
  const count = buf[1]
  if (buf.length < 2 + count) return null
  const methods: number[] = []
  for (let i = 0; i < count; i++) methods.push(buf[2 + i])
  return { methods, consumed: 2 + count }
}

/** The one-byte method choice the server answers with. */
export function socksMethodChoice(method: number): Uint8Array {
  return new Uint8Array([SOCKS5_VERSION, method & 0xff])
}

/** A parsed CONNECT request. */
export interface SocksRequest {
  command: number
  host: string
  port: number
  consumed: number
}

/** Reads a request header, or null when incomplete/unsupported. */
export function parseSocksRequest(buf: Uint8Array): SocksRequest | null {
  if (buf.length < 7) return null
  if (buf[0] !== SOCKS5_VERSION) return null
  const command = buf[1]
  if (buf[2] !== 0x00) return null
  const atyp = buf[3]
  if (atyp === SOCKS5_ATYP_IPV4) {
    if (buf.length < 10) return null
    const host = [buf[4], buf[5], buf[6], buf[7]].join('.')
    const port = (buf[8] << 8) | buf[9]
    return { command, host, port, consumed: 10 }
  }
  if (atyp === SOCKS5_ATYP_DOMAIN) {
    const len = buf[4]
    if (buf.length < 5 + len + 2) return null
    let host = ''
    for (let i = 0; i < len; i++) host += String.fromCharCode(buf[5 + i])
    const port = (buf[5 + len] << 8) | buf[6 + len]
    return { command, host, port, consumed: 7 + len }
  }
  if (atyp === SOCKS5_ATYP_IPV6) {
    if (buf.length < 22) return null
    const groups: string[] = []
    for (let i = 0; i < 16; i += 2) {
      groups.push(((buf[4 + i] << 8) | buf[5 + i]).toString(16))
    }
    const port = (buf[20] << 8) | buf[21]
    return { command, host: groups.join(':'), port, consumed: 22 }
  }
  return null
}

/** Builds the reply header. The bound address echoes the request; clients ignore it. */
export function socksReply(reply: number, host: string, port: number): Uint8Array {
  const isV4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
  const body: number[] = [SOCKS5_VERSION, reply & 0xff, 0x00]
  if (isV4) {
    body.push(SOCKS5_ATYP_IPV4)
    for (const octet of host.split('.')) body.push(Number(octet) & 0xff)
  } else {
    const bytes = host.length > 255 ? host.slice(0, 255) : host
    body.push(SOCKS5_ATYP_DOMAIN, bytes.length)
    for (let i = 0; i < bytes.length; i++) body.push(bytes.charCodeAt(i) & 0xff)
  }
  body.push((port >> 8) & 0xff, port & 0xff)
  return new Uint8Array(body)
}

/** The CONNECT request line sent to Fastly, including the trailing blank line. */
export function connectRequestLine(host: string, port: number, bearer: string, userAgent: string): string {
  return (
    `CONNECT ${host}:${port} HTTP/1.1\r\n` +
    `Host: ${host}:${port}\r\n` +
    `Proxy-Authorization: Bearer ${bearer}\r\n` +
    `User-Agent: ${userAgent}\r\n` +
    'Proxy-Connection: keep-alive\r\n' +
    '\r\n'
  )
}

/** Parses a CONNECT response's status line; null when the head is incomplete. */
export function parseConnectResponse(head: string): { status: number; headers: Map<string, string>; end: number } | null {
  const terminator = head.indexOf('\r\n\r\n')
  if (terminator < 0) return null
  const block = head.slice(0, terminator)
  const lines = block.split('\r\n')
  const statusMatch = /^HTTP\/1\.[01]\s+(\d{3})/.exec(lines[0] ?? '')
  if (!statusMatch) return null
  const headers = new Map<string, string>()
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
  }
  return { status: Number(statusMatch[1]), headers, end: terminator + 4 }
}

/* ------------------------------------------------------ account failover */

/** Default share of the allowance at which the next account takes over. */
export const DEFAULT_SWITCH_THRESHOLD_PERCENT = 90

/**
 * Decides whether an account should stop being used.
 *
 * A spent allowance always switches. Otherwise the configured percentage of the monthly
 * cap is the trigger, so a heavy user rolls over before hitting a hard block.
 */
export function shouldSwitchAccount(
  usage: QuotaUsage | null,
  thresholdPercent: number,
  nowMs: number
): { switch: boolean; reason: 'exhausted' | 'threshold' | 'none' } {
  if (!usage) return { switch: false, reason: 'none' }
  if (usage.unlimited) return { switch: false, reason: 'none' }
  if (quotaExhausted(usage)) return { switch: true, reason: 'exhausted' }
  const threshold = Math.min(100, Math.max(1, thresholdPercent)) / 100
  if (quotaUsedFraction(usage) >= threshold) return { switch: true, reason: 'threshold' }
  // Past the reset instant the allowance refills, so never switch on stale numbers.
  if (usage.resetAtMs !== null && usage.resetAtMs <= nowMs) return { switch: false, reason: 'none' }
  return { switch: false, reason: 'none' }
}

/** Picks the next enabled account after `currentId`, wrapping around. Null when none. */
export function nextAccountId(ids: string[], enabledIds: string[], currentId: string | null): string | null {
  const usable = ids.filter((id) => enabledIds.includes(id))
  if (usable.length === 0) return null
  if (!currentId) return usable[0]
  const at = usable.indexOf(currentId)
  if (at < 0) return usable[0]
  if (usable.length === 1) return null
  return usable[(at + 1) % usable.length]
}

/* ------------------------------------------------------------- accounts */

/** A stored Firefox Account, as the vault keeps it. */
export interface FpnAccountRecord {
  id: string
  email: string
  /** Lower-cased email FxA itself returned; login must use this spelling. */
  canonicalEmail?: string
  uid?: string
  accessToken: string
  refreshToken: string
  scope: string
  /** Epoch ms when the OAuth token was obtained. */
  obtainedAtMs: number
  /** Token lifetime in seconds, as the OAuth response reported it. */
  expiresInSec: number
  /** The session token, kept so the second-factor steps can be resumed. */
  sessionToken?: string
  keyFetchToken?: string
  createdAtMs: number
  /**
   * The account password, so a token can be re-minted after a refresh-token loss.
   * Lives only inside the encrypted vault and is never sent to the renderer.
   */
  password?: string
}

/** Non-secret view for the renderer. */
export interface FpnAccountView {
  id: string
  /** `m•••@example.com` — never the full address. */
  emailMasked: string
  uid: string | null
  hasPassword: boolean
  sessionVerified: boolean
  createdAtMs: number
  /** Live usage, when Guardian reported it. */
  usage: QuotaUsage | null
  /** Epoch ms until which the OAuth access token is usable. */
  tokenExpiresAtMs: number | null
  lastError: string | null
}

export interface FpnSettings {
  /** Which location to exit from: '' = recommended, a country code, or 'fastest'. */
  country: string
  /** 'h1' | 'h2'; h2 multiplexes, h1 survives networks that kill long-lived streams. */
  transport: 'h1' | 'h2'
  /** Prefer IPv6 for Mozilla's own endpoints. */
  ipVersion: 'auto' | 'ipv4' | 'ipv6'
  /** Share of the monthly allowance that triggers a failover. */
  switchThresholdPercent: number
  /** Re-read usage from Guardian after this many bytes tunnelled. */
  quotaCheckBytes: number
}

export const FPN_DEFAULT_SETTINGS: FpnSettings = {
  country: '',
  transport: 'h2',
  ipVersion: 'auto',
  switchThresholdPercent: DEFAULT_SWITCH_THRESHOLD_PERCENT,
  quotaCheckBytes: 512 * 1024 * 1024
}

/** `'fastest'` selects the location with the lowest CONNECT round-trip. */
export const FPN_FASTEST = 'fastest'

/** Live status of the FPN bridge, for the renderer. */
export interface FpnState {
  accounts: FpnAccountView[]
  activeAccountId: string | null
  /** Ordered account ids; the first enabled one is used. */
  order: string[]
  signingIn: boolean
  /** What the sign-in flow is waiting for, if anything. */
  step: FxaStep
  stepMessage: string | null
  bridgeListening: boolean
  bridgePort: number | null
  /** The location traffic currently exits from. */
  exitCountryCode: string | null
  exitCountryName: string | null
  exitCityName: string | null
  exitHost: string | null
  transport: 'h1' | 'h2' | null
  /** Epoch ms until which the current proxy pass is trusted. */
  passExpiresAtMs: number | null
  usage: QuotaUsage | null
  serverCount: number
  locationCount: number
  /** Epoch ms of the last successful server-list refresh. */
  serverListFetchedAtMs: number | null
  firefoxVersion: string | null
  lastError: string | null
  /** Per-location CONNECT latency, filled by the speed test. */
  pings: FpnPing[]
  pinging: boolean
}

export interface FpnPing {
  code: string
  name: string
  city: string
  host: string
  recommended: boolean
  /** Round-trip of a CONNECT through this location, or null on failure. */
  latencyMs: number | null
  error: string | null
}

export const FPN_EMPTY_STATE: FpnState = {
  accounts: [],
  activeAccountId: null,
  order: [],
  signingIn: false,
  step: 'failed',
  stepMessage: null,
  bridgeListening: false,
  bridgePort: null,
  exitCountryCode: null,
  exitCountryName: null,
  exitCityName: null,
  exitHost: null,
  transport: null,
  passExpiresAtMs: null,
  usage: null,
  serverCount: 0,
  locationCount: 0,
  serverListFetchedAtMs: null,
  firefoxVersion: null,
  lastError: null,
  pings: [],
  pinging: false
}

/** Speed-test knobs: every egress sits on Fastly anycast, so only CONNECT timing differs. */
export const PING_TARGET_HOST = 'www.google.com'
export const PING_TARGET_PORT = 443
export const PING_ATTEMPTS = 2
export const PING_PARALLEL = 8
export const PING_SESSION_TIMEOUT_MS = 12_000
export const PING_TOTAL_LIMIT_MS = 120_000

/* --------------------------------------------------------------- helpers */

/** Base64url decode without a Node dependency, so the renderer can use it too. */
export function base64UrlDecode(value: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  const clean = value.replace(/[^A-Za-z0-9_-]/g, '')
  const bytes: number[] = []
  let buffer = 0
  let bits = 0
  for (const char of clean) {
    const idx = alphabet.indexOf(char)
    if (idx < 0) throw new Error('invalid base64url character')
    buffer = (buffer << 6) | idx
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >> bits) & 0xff)
    }
  }
  // Decode as UTF-8; claims are ASCII in practice but must not corrupt if they are not.
  return bytesToUtf8(bytes)
}

function bytesToUtf8(bytes: number[]): string {
  let out = ''
  let i = 0
  while (i < bytes.length) {
    const byte = bytes[i]
    let code: number
    let width: number
    if (byte < 0x80) {
      code = byte
      width = 1
    } else if ((byte & 0xe0) === 0xc0) {
      code = byte & 0x1f
      width = 2
    } else if ((byte & 0xf0) === 0xe0) {
      code = byte & 0x0f
      width = 3
    } else if ((byte & 0xf8) === 0xf0) {
      code = byte & 0x07
      width = 4
    } else {
      i++
      continue
    }
    for (let k = 1; k < width; k++) {
      const next = bytes[i + k]
      if ((next & 0xc0) !== 0x80) break
      code = (code << 6) | (next & 0x3f)
    }
    i += width
    out += String.fromCodePoint(code)
  }
  return out
}

/**
 * Pseudo server id for the Mozilla VPN (FPN) exit.
 *
 * It is not stored in the vault: it is synthesised on demand, so a subscription refresh
 * cannot delete it and selecting it reads exactly like selecting any other server.
 */
export const FPN_SERVER_ID = 'fpn'

/** Hides all but the first character and the domain of an email address. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@')
  if (at <= 0) return '•'.repeat(Math.max(1, email.length))
  const local = email.slice(0, at)
  const domain = email.slice(at)
  const first = local.slice(0, 1)
  return first + '•'.repeat(Math.max(1, local.length - 1)) + domain
}
