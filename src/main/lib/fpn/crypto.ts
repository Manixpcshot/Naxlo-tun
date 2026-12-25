/**
 * Crypto for the Firefox Account / Mozilla VPN handshake.
 *
 * FxA predates OAuth2's PKCE-only world: a password login is a PBKDF2 "quick stretch"
 * followed by an HKDF step, and every subsequent call is authenticated with a HAWK
 * signature derived from the session token. None of that can be delegated to a library
 * here, so the primitives live in one file and the pure string layout stays in
 * `src/shared/fpn.ts` where the test suite pins it.
 */

import {
  createHmac,
  hkdfSync,
  pbkdf2Sync,
  randomBytes,
  randomUUID,
  createHash
} from 'node:crypto'
import {
  HAWK_DERIVE_LENGTH,
  HAWK_ID_LENGTH,
  HAWK_KEY_OFFSET,
  HKDF_LENGTH,
  PBKDF2_LENGTH,
  PBKDF2_ROUNDS,
  authPwInfo,
  hawkContextInfo,
  hawkHeader,
  hawkNormalisedString,
  hawkUrlParts,
  quickStretchSalt
} from '../../../shared/fpn'

/** HAWK credentials derived from one of FxA's hex tokens. */
export interface HawkCredentials {
  id: string
  /** Raw key bytes; kept binary because the MAC is computed over them directly. */
  key: Buffer
}

/** HKDF-SHA256 expansion. `salt` of a single zero byte is what FxA uses for authPW. */
export function hkdfSha256(ikm: Buffer, salt: Buffer, info: string, length: number): Buffer {
  const out = hkdfSync('sha256', ikm, salt, Buffer.from(info, 'utf8'), length)
  return Buffer.from(out)
}

/** The quick stretch: PBKDF2-SHA256 over the account email, 1000 rounds, 32 bytes. */
export function quickStretch(email: string, password: string): Buffer {
  return pbkdf2Sync(Buffer.from(password, 'utf8'), Buffer.from(quickStretchSalt(email), 'utf8'), PBKDF2_ROUNDS, PBKDF2_LENGTH, 'sha256')
}

/** `authPW` — the secret sent to `/account/login`, as lowercase hex. */
export function deriveAuthPw(email: string, password: string): string {
  const stretched = quickStretch(email, password)
  return hkdfSha256(stretched, Buffer.from([0x00]), authPwInfo(), HKDF_LENGTH).toString('hex')
}

/** Cuts HAWK id/key out of a session (or key-fetch) token given as hex. */
export function deriveHawkCredentials(tokenHex: string, context: string): HawkCredentials {
  const token = Buffer.from(tokenHex, 'hex')
  const material = hkdfSha256(token, Buffer.alloc(0), hawkContextInfo(context), HAWK_DERIVE_LENGTH)
  return {
    id: material.subarray(0, HAWK_ID_LENGTH).toString('hex'),
    key: material.subarray(HAWK_KEY_OFFSET, HAWK_KEY_OFFSET + 32)
  }
}

/** Base64 SHA-256, as HAWK wants both the payload hash and the MAC. */
export function sha256Base64(input: Buffer | string): string {
  return createHash('sha256').update(input).digest('base64')
}

/** The HAWK hash of a request body, bound to its content type. */
export function hawkPayloadHash(body: string, contentType = 'application/json'): string {
  return sha256Base64(Buffer.from(`hawk.1.payload\n${contentType}\n${body}\n`, 'utf8'))
}

/** An empty-payload hash: GET/HEAD requests still carry one. */
export function hawkEmptyPayloadHash(): string {
  return hawkPayloadHash('')
}

export interface HawkSignOptions {
  method: string
  url: string
  credentials: HawkCredentials
  /** Body hash; omit for bodiless requests (an empty-string hash is used). */
  payloadHash?: string
  ext?: string
  /** Override for tests; otherwise the current unix second. */
  ts?: number
  nonce?: string
}

/** Produces the `Authorization` header value for one request. */
export function signHawk(options: HawkSignOptions): { header: string; ts: number; nonce: string } {
  const { host, port, resource } = hawkUrlParts(options.url)
  const ts = options.ts ?? Math.floor(Date.now() / 1000)
  const nonce = options.nonce ?? randomBytes(6).toString('base64url')
  const hash = options.payloadHash ?? hawkEmptyPayloadHash()
  const normalised = hawkNormalisedString({
    ts,
    nonce,
    method: options.method,
    resource,
    host,
    port,
    hash,
    ext: options.ext
  })
  const mac = createHmac('sha256', options.credentials.key).update(normalised, 'utf8').digest('base64')
  return {
    header: hawkHeader({ id: options.credentials.id, ts, nonce, mac, hash, ext: options.ext }),
    ts,
    nonce
  }
}

/** A random identifier that is safe to put in a URL or a JSON body. */
export function randomToken(bytes = 16): string {
  return randomBytes(bytes).toString('base64url')
}

/** PKCE: 32 random bytes → verifier, and its S256 challenge. */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier, 'utf8').digest('base64url')
  return { verifier, challenge }
}

/** A stable, non-secret local id for a stored account. */
export function accountKeyId(uid: string, email: string): string {
  const seed = `${uid || ''}|${(email || '').toLowerCase()}`
  return createHash('sha256').update(seed, 'utf8').digest('hex').slice(0, 16)
}

/** Local id used when the uid is not known yet (mid sign-in). */
export function tempAccountId(): string {
  return randomUUID().replace(/-/g, '').slice(0, 16)
}
