/**
 * Firefox Accounts client — sign-in, second factors and the OAuth token exchange.
 *
 * The flow Mozilla's own VPN uses: derive `authPW` from the password, POST
 * `/v1/account/login`, satisfy whatever second factor the account demands (email code,
 * TOTP, an unblock code), then trade the verified session for an OAuth token scoped to
 * `https://identity.mozilla.com/apps/vpn`. Every call after login is HAWK-signed with
 * credentials cut from the session token.
 *
 * Two behaviours are easy to get wrong and both are handled here: FxA rejects an email
 * whose letter case differs from the stored one (errno 120 — retry once with its own
 * spelling) and it can block a login outright pending an emailed unblock code (errno 125).
 */

import {
  FXA_CLIENT_ID,
  FXA_DEVICE_NAME,
  FXA_DEVICE_TYPE,
  FXA_ERRNO,
  FXA_ORIGIN,
  FXA_OAUTH_ORIGIN,
  FXA_SCOPE,
  fxaStepOf,
  normaliseCode,
  type FxaLoginResponse,
  type FxaStep
} from '../../../shared/fpn'
import { deriveAuthPw, deriveHawkCredentials, hawkPayloadHash, pkcePair, signHawk } from './crypto'
import { jsonNumber, jsonString, jsonRequest, oauthJsonHeaders, type JsonResponse } from './http'
import { log } from '../logger'

/** FxA's account API base, including the version segment. */
export const FXA_AUTH_SERVER = `${FXA_ORIGIN}/v1`
/** The OAuth token endpoint lives on its own host. */
export const FXA_TOKEN_URL = `${FXA_OAUTH_ORIGIN}/v1/token`
/** The authorization endpoint used by the PKCE fallback. */
export const FXA_AUTHORIZATION_URL = `${FXA_AUTH_SERVER}/oauth/authorization`

/** An FxA API failure, carrying the `errno` the caller must branch on. */
export class FxaError extends Error {
  readonly errno: number
  readonly status: number
  /** The server's own spelling of the email, when errno 120 says it differs. */
  readonly email?: string
  constructor(message: string, errno: number, status: number, email?: string) {
    super(message)
    this.name = 'FxaError'
    this.errno = errno
    this.status = status
    this.email = email
  }
}

/** What a completed password sign-in yields. */
export interface FxaSession {
  uid: string
  email: string
  sessionToken: string
  keyFetchToken?: string
  verified: boolean
  /** What the UI must collect next, when the session is not verified yet. */
  step: FxaStep
}

/** What the OAuth exchange yields. */
export interface FxaOAuthTokens {
  accessToken: string
  refreshToken: string
  scope: string
  /** Lifetime in seconds; absent means the server did not say. */
  expiresInSec: number
  obtainedAtMs: number
}

/* ------------------------------------------------------------------- login */

export interface LoginOptions {
  /** Unblock code from the "your account was blocked" email. */
  unblockCode?: string
  /** Abort the whole exchange. */
  signal?: AbortSignal
}

/**
 * Signs in with an email and password.
 *
 * Retries the documented recoverable failures automatically: a case mismatch (errno 120)
 * is retried once with FxA's spelling, and a deployment that rejects the
 * `verificationMethod` hint is asked again without it.
 */
export async function loginWithPassword(
  email: string,
  password: string,
  options: LoginOptions = {}
): Promise<FxaSession> {
  const typed = email.trim()
  const lower = typed.toLowerCase()

  let response = await loginAttempt(typed, typed, password, 'email-2fa', options)
  if (response.status !== 200) {
    const error = apiError(response)
    if (error.errno === FXA_ERRNO.incorrectEmailCase && error.email) {
      log.info('fpn', `FxA rejected the email case; retrying with ${error.email.length} chars`)
      response = await loginAttempt(error.email, typed, password, 'email-2fa', options)
    } else if (error.errno === 109) {
      // Unknown parameter: this deployment does not accept the verification hint.
      response = await loginAttempt(lower, typed, password, '', options)
    }
  }
  if (response.status !== 200) throw apiError(response)

  const body = response.json as FxaLoginResponse
  const sessionToken = jsonString(body as unknown as Record<string, unknown>, 'sessionToken') ?? ''
  const keyFetchToken = jsonString(body as unknown as Record<string, unknown>, 'keyFetchToken') ?? undefined
  const uid = jsonString(body as unknown as Record<string, unknown>, 'uid') ?? ''
  const verified = body.verified === true
  const step = fxaStepOf(body, sessionToken.length > 0)
  if (!sessionToken) {
    throw new FxaError('Sign-in did not return a session token', errorNumberOf(response.json), response.status)
  }

  return { uid, email: lower, sessionToken, keyFetchToken, verified, step }
}

async function loginAttempt(
  email: string,
  originalLoginEmail: string,
  password: string,
  verificationMethod: string,
  options: LoginOptions
): Promise<JsonResponse> {
  const body: Record<string, string> = { email, authPW: deriveAuthPw(email, password) }
  if (originalLoginEmail && originalLoginEmail !== email) body.originalLoginEmail = originalLoginEmail
  if (verificationMethod) body.verificationMethod = verificationMethod
  if (options.unblockCode) body.unblockCode = normaliseCode(options.unblockCode)
  return jsonRequest(`${FXA_AUTH_SERVER}/account/login`, {
    method: 'POST',
    body,
    headers: oauthJsonHeaders(),
    signal: options.signal
  })
}

/** Sends (or re-sends) the unblock code for a blocked account. */
export async function sendUnblockCode(email: string): Promise<boolean> {
  const response = await jsonRequest(`${FXA_AUTH_SERVER}/account/login/send_unblock_code`, {
    method: 'POST',
    body: { email: email.trim().toLowerCase() },
    headers: oauthJsonHeaders()
  })
  return response.status === 200
}

/* ------------------------------------------------------ second factors */

/** Submits a TOTP code from an authenticator app. */
export async function verifyTotp(sessionToken: string, code: string): Promise<boolean> {
  const response = await hawkRequest(
    `${FXA_AUTH_SERVER}/session/verify/totp`,
    'POST',
    { code: normaliseCode(code) },
    sessionToken
  )
  // `success: false` is a wrong code, not a failure of the call itself.
  return response.status === 200 && response.json.success !== false
}

/** Submits the six-digit code FxA emailed at sign-in. */
export async function verifyEmailCode(sessionToken: string, code: string): Promise<boolean> {
  const response = await hawkRequest(
    `${FXA_AUTH_SERVER}/session/verify_code`,
    'POST',
    { code: normaliseCode(code) },
    sessionToken
  )
  return response.status === 200
}

/** Polls whether the session has become verified — how a clicked email link is noticed. */
export async function emailStatus(sessionToken: string): Promise<{ verified: boolean; email: string | null } | null> {
  const response = await hawkRequest(`${FXA_AUTH_SERVER}/recovery_email/status`, 'GET', undefined, sessionToken)
  if (response.status !== 200) return null
  return {
    verified: response.json.verified === true,
    email: jsonString(response.json, 'email')
  }
}

/* ------------------------------------------------------------------ OAuth */

/**
 * Exchanges a verified session for VPN-scoped OAuth tokens.
 *
 * Uses FxA's `fxa-credentials` grant, which needs no user interaction because the session
 * itself authorises it. A response missing either token is treated as a failure: a pass
 * that cannot be refreshed silently dies hours later, far from its cause.
 */
export async function exchangeSessionForTokens(session: FxaSession): Promise<FxaOAuthTokens> {
  const body = {
    client_id: FXA_CLIENT_ID,
    grant_type: 'fxa-credentials',
    scope: FXA_SCOPE,
    access_type: 'offline'
  }
  const response = await hawkRequest(FXA_TOKEN_URL, 'POST', body, session.sessionToken)
  if (response.status !== 200) throw apiError(response)
  return tokensOf(response.json)
}

/** Refreshes an OAuth token pair, keeping the old refresh token if none is returned. */
export async function refreshTokens(current: FxaOAuthTokens): Promise<FxaOAuthTokens> {
  const response = await jsonRequest(FXA_TOKEN_URL, {
    method: 'POST',
    body: { client_id: FXA_CLIENT_ID, grant_type: 'refresh_token', refresh_token: current.refreshToken },
    headers: oauthJsonHeaders()
  })
  if (response.status !== 200) throw apiError(response)
  const next = tokensOf(response.json, true)
  if (!next.refreshToken) next.refreshToken = current.refreshToken
  return next
}

function tokensOf(json: Record<string, unknown>, allowMissingRefresh = false): FxaOAuthTokens {
  const accessToken = jsonString(json, 'access_token') ?? ''
  const refreshToken = jsonString(json, 'refresh_token') ?? ''
  if (!accessToken) throw new FxaError('OAuth response carried no access token', 0, 200)
  if (!refreshToken && !allowMissingRefresh) {
    // Without a refresh token the account would need a full re-sign-in in hours.
    throw new FxaError('OAuth response carried no refresh token', 0, 200)
  }
  return {
    accessToken,
    refreshToken,
    scope: jsonString(json, 'scope') ?? FXA_SCOPE,
    expiresInSec: jsonNumber(json, 'expires_in') ?? 0,
    obtainedAtMs: Date.now()
  }
}

/**
 * PKCE fallback: asks FxA for an authorization code, then swaps it for tokens.
 *
 * Used when the credentials grant is refused (HTTP 406 from the challenge layer). The
 * code must never be logged: it is a bearer credential valid for a minute.
 */
export async function exchangeSessionViaPkce(session: FxaSession): Promise<FxaOAuthTokens | null> {
  const { verifier, challenge } = pkcePair()
  const state = pkcePair().verifier.slice(0, 16)
  const response = await hawkRequest(
    FXA_AUTHORIZATION_URL,
    'POST',
    {
      client_id: FXA_CLIENT_ID,
      response_type: 'code',
      scope: FXA_SCOPE,
      state,
      access_type: 'offline',
      code_challenge: challenge,
      code_challenge_method: 'S256'
    },
    session.sessionToken
  )
  if (response.status === 406) return null
  if (response.status !== 200) return null
  const code = jsonString(response.json, 'code') ?? ''
  const returnedState = jsonString(response.json, 'state') ?? ''
  if (!code || returnedState !== state) return null

  const tokenResponse = await jsonRequest(FXA_TOKEN_URL, {
    method: 'POST',
    body: { client_id: FXA_CLIENT_ID, grant_type: 'authorization_code', code, code_verifier: verifier },
    headers: oauthJsonHeaders()
  })
  if (tokenResponse.status !== 200) return null
  return tokensOf(tokenResponse.json)
}

/** Registers the client in the account's device list, so it appears in FxA's UI. */
export async function registerDevice(sessionToken: string): Promise<boolean> {
  const response = await hawkRequest(
    `${FXA_AUTH_SERVER}/account/device`,
    'POST',
    { name: FXA_DEVICE_NAME, type: FXA_DEVICE_TYPE },
    sessionToken
  )
  return response.status === 200
}

/** Destroys the session server-side; used by "remove account". */
export async function destroySession(sessionToken: string | undefined): Promise<void> {
  if (!sessionToken) return
  try {
    await hawkRequest(`${FXA_AUTH_SERVER}/session/destroy`, 'POST', {}, sessionToken)
  } catch {
    // A failed logout must never block removing an account locally.
  }
}

/* ------------------------------------------------------------- internals */

/** Performs a HAWK-signed call. The signature covers the body hash when there is one. */
async function hawkRequest(
  url: string,
  method: 'GET' | 'POST',
  body: unknown,
  sessionToken: string
): Promise<JsonResponse> {
  const credentials = deriveHawkCredentials(sessionToken, 'sessionToken')
  const bodyText = body === undefined ? undefined : JSON.stringify(body)
  const { header } = signHawk({
    method,
    url,
    credentials,
    payloadHash: bodyText === undefined ? undefined : hawkPayloadHash(bodyText)
  })
  return jsonRequest(url, {
    method,
    rawBody: bodyText,
    headers: { ...oauthJsonHeaders(), Authorization: header }
  })
}

function errorNumberOf(json: Record<string, unknown>): number {
  return jsonNumber(json, 'errno') ?? 0
}

/** Turns a non-200 response into an `FxaError`, reading only `errno`/`message`/`email`. */
export function apiError(response: JsonResponse): FxaError {
  const errno = errorNumberOf(response.json)
  const message = jsonString(response.json, 'message') ?? `FxA returned ${response.status}`
  const email = jsonString(response.json, 'email') ?? undefined
  return new FxaError(message, errno, response.status, email)
}

/** A short, safe description of an FxA failure for the UI. Never echoes a body. */
export function describeFxaError(error: unknown): string {
  if (error instanceof FxaError) {
    switch (error.errno) {
      case FXA_ERRNO.unknownAccount:
        return 'unknown-account'
      case FXA_ERRNO.requestBlocked:
        return 'blocked'
      case FXA_ERRNO.incorrectEmailCase:
        return 'email-case'
      case FXA_ERRNO.invalidToken:
        return 'invalid-token'
      case FXA_ERRNO.plainLoginRequired:
        return 'plain-login'
      default:
        return error.errno ? `errno-${error.errno}` : `status-${error.status}`
    }
  }
  if (error instanceof Error) return error.name
  return 'unknown'
}
