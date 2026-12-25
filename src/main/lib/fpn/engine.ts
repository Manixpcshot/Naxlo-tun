/**
 * The Mozilla VPN (FPN) engine: accounts, passes, exits and the bridge.
 *
 * This is the piece that makes a Firefox Account behave like a Naxlo server. It owns the
 * stored accounts and their failover order, keeps an OAuth token and a Guardian proxy pass
 * fresh in memory, decides which Fastly endpoint traffic leaves from, and runs the local
 * SOCKS5 bridge that Xray connects to.
 *
 * Nothing here is secret-safe by accident: tokens and passes live only in memory or inside
 * the encrypted vault, are registered with the log redactor the moment they exist, and only
 * masked summaries ever cross into the renderer.
 */

import {
  FPN_DEFAULT_SETTINGS,
  FPN_EMPTY_STATE,
  FPN_FASTEST,
  FXA_SCOPE,
  PASS_RENEW_MARGIN_MS,
  QUOTA_TOTAL_BYTES,
  candidatesFor,
  maskEmail,
  nextAccountId,
  passRenewAtMs,
  quotaExhausted,
  shouldSwitchAccount,
  type ConnectCandidate,
  type FpnAccountRecord,
  type FpnAccountView,
  type FpnPing,
  type FpnState,
  type FxaStep,
  type QuotaUsage
} from '../../../shared/fpn'
import { L, type LString } from '../../../shared/i18n'
import { getSettings } from '../settings'
import { getVault, persistNow, registerFpnPass, updateVault } from '../secretStore'
import { log } from '../logger'
import { patchState, toast } from '../../state'
import { accountKeyId } from './crypto'
import {
  destroySession,
  exchangeSessionForTokens,
  exchangeSessionViaPkce,
  loginWithPassword,
  refreshTokens,
  registerDevice,
  sendUnblockCode,
  verifyEmailCode,
  verifyTotp,
  emailStatus,
  FxaError,
  describeFxaError,
  type FxaOAuthTokens,
  type FxaSession
} from './fxa'
import {
  activate,
  describePass,
  fetchEntitlement,
  fetchProxyPass,
  fetchUsage,
  GuardianError,
  quotaWaitMs,
  type ProxyPass
} from './guardian'
import { getServerList, refreshFirefoxVersion, SERVERLIST_TTL_MS } from './servers'
import { currentFirefoxVersion, firefoxHeaders, NetworkError, networkErrorMessage } from './http'
import { FpnBridge, type TunnelProvider } from './tunnel'
import { ExitSelector, type SelectionState } from './selection'

/** How early an OAuth token is refreshed relative to its own expiry. */
const TOKEN_RENEW_MARGIN_MS = 5 * 60_000
/** How often the renewal timers are re-armed, so a sleep cannot stall them forever. */
const WATCHDOG_MS = 2 * 60_000
/** Retry spacing after a transient failure. */
const TRANSIENT_RETRY_MS = 30_000
/** Retry spacing after a terminal one. */
const TERMINAL_RETRY_MS = 15 * 60_000
/** A sign-in that is not finished within this long is abandoned. */
const SIGNIN_DEADLINE_MS = 15 * 60_000
/** Rejected second-factor codes before the attempt is dropped. */
const MAX_CODE_ATTEMPTS = 5

interface PendingSignIn {
  session: FxaSession
  step: FxaStep
  email: string
  password?: string
  startedAtMs: number
  codeAttempts: number
  /** Set while a browser sign-in is open. */
  viaBrowser: boolean
}

interface AccountRuntime {
  tokens: FxaOAuthTokens
  pass: ProxyPass | null
  usage: QuotaUsage | null
  usageError: string | null
  lastError: string | null
  /** Bytes tunnelled since the usage headers were last read. */
  bytesSinceCheck: number
  renewTimer: NodeJS.Timeout | null
  tokenTimer: NodeJS.Timeout | null
}

/**
 * One engine for the whole app.
 *
 * It is also the `TunnelProvider` the bridge asks for a credential and an exit, so the
 * rotating pass reaches new tunnels without any of them being told about it.
 */
class FpnEngine implements TunnelProvider {
  private readonly runtimes = new Map<string, AccountRuntime>()
  private readonly selector = new ExitSelector(() => getSettings().fpnCountry)
  private bridge: FpnBridge | null = null
  private pending: PendingSignIn | null = null
  private watchdog: NodeJS.Timeout | null = null
  private pruneTimer: NodeJS.Timeout | null = null
  private pass: ProxyPass | null = null
  private state: FpnState = { ...FPN_EMPTY_STATE }
  private activeId: string | null = null
  private candidates: ConnectCandidate[] = []
  private started = false
  /** A sign-in or engine message the UI must see even when a runtime has its own error. */
  private notice: string | null = null

  /* ------------------------------------------------------------- lifecycle */

  /** Loads stored accounts and arms the timers. Called once from main's boot. */
  async init(): Promise<void> {
    if (this.started) return
    this.started = true
    const vault = getVault()
    for (const account of vault.fpnAccounts) this.adopt(account)
    this.activeId = vault.fpnActiveId ?? vault.fpnOrder[0] ?? vault.fpnAccounts[0]?.id ?? null
    this.selector.restore(loadSelection())
    this.publish()

    this.watchdog = setInterval(() => {
      this.watchdogTick().catch((error) => log.info('fpn', `watchdog failed (${reasonOf(error)})`))
    }, WATCHDOG_MS)
    this.pruneTimer = setInterval(() => this.bridge?.pruneIdleSessions(), 30_000)

    // Refresh the fleet in the background so the first connect is not slowed by it.
    this.refreshServers(false).catch(() => undefined)
    log.info('fpn', `engine started with ${vault.fpnAccounts.length} stored account(s)`)
  }

  /** Releases everything: bridge, timers, in-memory passes. */
  async dispose(): Promise<void> {
    if (!this.started) return
    this.started = false
    if (this.watchdog) clearInterval(this.watchdog)
    if (this.pruneTimer) clearInterval(this.pruneTimer)
    this.watchdog = null
    this.pruneTimer = null
    for (const runtime of this.runtimes.values()) this.clearTimers(runtime)
    this.runtimes.clear()
    await this.stopBridge()
  }

  /* ----------------------------------------------------------------- state */

  /** The renderer-facing snapshot. Secrets never appear here. */
  getState(): FpnState {
    return this.state
  }

  /** Publishes the current snapshot into the app state, which the UI subscribes to. */
  publish(): void {
    this.state = this.buildState()
    patchState({ fpn: this.state })
  }

  private buildState(): FpnState {
    const vault = getVault()
    const accounts: FpnAccountView[] = vault.fpnAccounts.map((record) => this.viewOf(record))
    const active = this.activeId ? this.runtimes.get(this.activeId) : null
    const exit = this.selector.pick()
    const settings = getSettings()
    return {
      accounts,
      activeAccountId: this.activeId,
      order: vault.fpnOrder.filter((id) => accounts.some((a) => a.id === id)),
      signingIn: this.pending !== null,
      step: this.pending?.step ?? 'failed',
      stepMessage: this.pending ? this.pendingMessage() : this.state.stepMessage,
      bridgeListening: this.bridge?.listening ?? false,
      bridgePort: this.bridge?.port ?? null,
      exitCountryCode: exit?.countryCode ?? null,
      exitCountryName: exit?.countryName ?? null,
      exitCityName: exit?.cityName ?? null,
      exitHost: exit ? `${exit.host}:${exit.port}` : null,
      transport: this.bridge?.listening ? settings.fpnTransport : null,
      passExpiresAtMs: this.pass?.expiresAtMs ?? active?.pass?.expiresAtMs ?? null,
      usage: active?.usage ?? null,
      serverCount: this.candidates.length,
      locationCount: new Set(this.candidates.map((c) => c.countryCode)).size,
      serverListFetchedAtMs: this.state.serverListFetchedAtMs,
      firefoxVersion: currentFirefoxVersion(),
      lastError: this.notice ?? active?.lastError ?? null,
      pings: this.state.pings,
      pinging: this.state.pinging
    }
  }

  private pendingMessage(): string | null {
    if (!this.pending) return null
    switch (this.pending.step) {
      case 'need-email-code':
        return 'A verification code was sent to the account email.'
      case 'need-totp':
        return 'Enter the code from the authenticator app.'
      case 'need-email-link':
        return 'Open the confirmation link FxA emailed, then continue here.'
      case 'need-unblock-code':
        return 'This sign-in was blocked. An unblock code was emailed.'
      case 'need-captcha':
        return 'Mozilla asks for a browser check. Use the browser sign-in instead.'
      default:
        return null
    }
  }

  private viewOf(record: FpnAccountRecord): FpnAccountView {
    const runtime = this.runtimes.get(record.id)
    return {
      id: record.id,
      emailMasked: maskEmail(record.email),
      uid: record.uid ?? null,
      hasPassword: !!record.password,
      sessionVerified: !!record.sessionToken,
      createdAtMs: record.createdAtMs,
      usage: runtime?.usage ?? null,
      tokenExpiresAtMs: tokenExpiryMs(record),
      lastError: runtime?.lastError ?? null
    }
  }

  /* -------------------------------------------------------------- accounts */

  /** Every stored account, in failover order. */
  accounts(): FpnAccountRecord[] {
    const vault = getVault()
    const ordered = vault.fpnOrder
      .map((id) => vault.fpnAccounts.find((a) => a.id === id))
      .filter((a): a is FpnAccountRecord => !!a)
    for (const account of vault.fpnAccounts) {
      if (!ordered.some((a) => a.id === account.id)) ordered.push(account)
    }
    return ordered
  }

  private record(id: string | null): FpnAccountRecord | null {
    if (!id) return null
    return getVault().fpnAccounts.find((a) => a.id === id) ?? null
  }

  private adopt(record: FpnAccountRecord): void {
    if (this.runtimes.has(record.id)) return
    this.runtimes.set(record.id, {
      tokens: {
        accessToken: record.accessToken,
        refreshToken: record.refreshToken,
        scope: record.scope,
        expiresInSec: record.expiresInSec,
        obtainedAtMs: record.obtainedAtMs
      },
      pass: null,
      usage: null,
      usageError: null,
      lastError: null,
      bytesSinceCheck: 0,
      renewTimer: null,
      tokenTimer: null
    })
  }

  /**
   * Signs in with an email and password.
   *
   * Resolves as soon as the account is usable; when FxA wants a second factor the returned
   * state carries `step` and the caller must feed `submitCode`.
   */
  async signIn(email: string, password: string): Promise<FpnState> {
    const trimmed = email.trim()
    if (!trimmed.includes('@') || !password) {
      return this.failSignIn(L('ایمیل یا گذرواژه نادرست است', 'Enter an email address and a password'))
    }
    if (getVault().fpnAccounts.length >= 8) {
      return this.failSignIn(L('حداکثر ۸ حساب ذخیره شده است', 'At most eight accounts can be stored'))
    }

    this.pending = {
      session: { uid: '', email: trimmed.toLowerCase(), sessionToken: '', verified: false, step: 'failed' },
      step: 'failed',
      email: trimmed.toLowerCase(),
      password,
      startedAtMs: Date.now(),
      codeAttempts: 0,
      viaBrowser: false
    }
    this.publish()

    try {
      const session = await loginWithPassword(trimmed, password)
      this.pending = { ...this.pending!, session, step: session.step, email: session.email, password }
      if (session.step === 'signed-in') {
        await this.finishSignIn(session, password)
      } else {
        log.info('fpn', `sign-in needs another step: ${session.step}`)
        this.publish()
      }
    } catch (error) {
      this.pending = null
      if (error instanceof FxaError && error.errno === 125) {
        // Blocked: an unblock code is on its way, or can be requested again.
        await sendUnblockCode(trimmed).catch(() => false)
        this.publish()
        return this.failSignIn(
          L(
            'ورود مسدود شد؛ کد رفع مسدودی به ایمیل شما ارسال شد',
            'Sign-in was blocked; an unblock code was emailed to you'
          ),
          true
        )
      }
      return this.failSignIn(signInErrorMessage(error))
    }
    return this.getState()
  }

  /** Continues a sign-in that needs an emailed code, a TOTP code, or an unblock code. */
  async submitCode(code: string, kind: 'email' | 'totp' | 'unblock' | 'auto' = 'auto'): Promise<FpnState> {
    const pending = this.pending
    if (!pending) return this.failSignIn(L('نشست ورود منقضی شده است', 'The sign-in session expired'))
    if (Date.now() - pending.startedAtMs > SIGNIN_DEADLINE_MS) {
      this.pending = null
      return this.failSignIn(L('زمان ورود تمام شد؛ دوباره تلاش کنید', 'Sign-in timed out; please try again'))
    }

    const wanted = kind === 'auto' ? guessCodeKind(pending.step) : kind
    pending.codeAttempts += 1
    if (pending.codeAttempts > MAX_CODE_ATTEMPTS) {
      this.pending = null
      return this.failSignIn(L('تعداد تلاش‌های ناموفق زیاد است', 'Too many rejected codes'))
    }

    try {
      let accepted = false
      if (wanted === 'unblock') {
        accepted = await this.retryLoginWithUnblock(code)
      } else if (wanted === 'totp') {
        accepted = await verifyTotp(pending.session.sessionToken, code)
      } else {
        accepted = await verifyEmailCode(pending.session.sessionToken, code)
      }

      if (!accepted) {
        this.publish()
        return this.failSignIn(L('کد پذیرفته نشد', 'That code was not accepted'), true)
      }

      const status = await emailStatus(pending.session.sessionToken)
      if (status && !status.verified) {
        // The code was taken but the session is still unverified; keep waiting.
        this.publish()
        return this.getState()
      }
      const verified: FxaSession = { ...pending.session, verified: true, step: 'signed-in' }
      await this.finishSignIn(verified, pending.password)
    } catch (error) {
      return this.failSignIn(signInErrorMessage(error), true)
    }
    return this.getState()
  }

  /** Re-runs the login with an unblock code, which is how errno 125 is cleared. */
  private async retryLoginWithUnblock(code: string): Promise<boolean> {
    const pending = this.pending
    if (!pending?.password) return false
    const session = await loginWithPassword(pending.email, pending.password, { unblockCode: code })
    pending.session = session
    pending.step = session.step
    if (session.step !== 'signed-in') {
      this.publish()
      return false
    }
    return true
  }

  /** Requests a fresh unblock code for a blocked sign-in. */
  async requestUnblockCode(email: string): Promise<boolean> {
    return sendUnblockCode(email)
  }

  /** Adopts a session captured by the embedded browser sign-in. */
  async adoptBrowserSession(sessionToken: string, email: string, keyFetchToken?: string): Promise<FpnState> {
    const session: FxaSession = {
      uid: '',
      email: email.toLowerCase(),
      sessionToken,
      keyFetchToken,
      verified: false,
      step: 'need-email-link'
    }
    this.pending = {
      session,
      step: 'need-email-link',
      email: session.email,
      startedAtMs: Date.now(),
      codeAttempts: 0,
      viaBrowser: true
    }
    this.publish()

    // Poll the session until FxA reports it verified, then trade it for tokens.
    const deadline = Date.now() + SIGNIN_DEADLINE_MS
    while (Date.now() < deadline) {
      const status = await emailStatus(sessionToken).catch(() => null)
      if (status?.verified) {
        try {
          await this.finishSignIn({ ...session, verified: true }, undefined)
          return this.getState()
        } catch (error) {
          return this.failSignIn(signInErrorMessage(error))
        }
      }
      await sleep(3_000)
    }
    this.pending = null
    return this.failSignIn(L('ورود در مرورگر کامل نشد', 'The browser sign-in did not complete'))
  }

  /** Finishes the token exchange and stores the account. */
  private async finishSignIn(session: FxaSession, password?: string): Promise<void> {
    let tokens = await exchangeSessionForTokens(session).catch(async (error) => {
      log.info('fpn', `credentials grant failed (${reasonOf(error)}); trying PKCE`)
      const fallback = await exchangeSessionViaPkce(session)
      if (!fallback) throw error
      return fallback
    })
    // One device record per refresh token keeps FxA's device list honest.
    await registerDevice(session.sessionToken).catch(() => false)

    const id = accountKeyId(session.uid, session.email)
    const record: FpnAccountRecord = {
      id,
      email: session.email,
      canonicalEmail: session.email,
      uid: session.uid || undefined,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      scope: tokens.scope,
      obtainedAtMs: tokens.obtainedAtMs,
      expiresInSec: tokens.expiresInSec,
      sessionToken: session.sessionToken,
      keyFetchToken: session.keyFetchToken,
      createdAtMs: Date.now(),
      password: password || undefined
    }
    this.storeAccount(record)
    this.adopt(record)
    const runtime = this.runtimes.get(id)!
    runtime.tokens = tokens
    runtime.lastError = null
    this.activeId = id
    updateVault({ fpnActiveId: id })
    this.pending = null
    this.notice = null
    this.pass = null
    log.info('fpn', `signed in ${maskEmail(record.email)}`)
    this.publish()

    // A brand-new account has never activated the proxy product.
    const entitled = await fetchEntitlement(tokens.accessToken).catch(() => null)
    if (entitled === false) {
      const ok = await activate(tokens.accessToken).catch(() => false)
      log.info('fpn', ok ? 'activated the proxy entitlement' : 'activation failed')
    }

    await this.refreshPass(true)
    toast(
      'success',
      L('حساب فایرفاکس اضافه شد', 'Firefox Account added', 'Firefox Hesabı eklendi'),
      L(
        `حساب ${maskEmail(record.email)} آمادهٔ اتصال است.`,
        `${maskEmail(record.email)} is ready to connect.`,
        `${maskEmail(record.email)} bağlanmaya hazır.`
      )
    )
  }

  /** Writes an account into the vault, keeping the failover order in step. */
  private storeAccount(record: FpnAccountRecord): void {
    const vault = getVault()
    const accounts = vault.fpnAccounts.filter((a) => a.id !== record.id)
    accounts.push(record)
    const order = vault.fpnOrder.filter((id) => id !== record.id)
    order.push(record.id)
    updateVault({ fpnAccounts: accounts, fpnOrder: order })
    persistNow()
  }

  /** Forgets an account locally and destroys its FxA session. */
  async removeAccount(id: string): Promise<FpnState> {
    const vault = getVault()
    const record = vault.fpnAccounts.find((a) => a.id === id)
    if (!record) return this.getState()

    const runtime = this.runtimes.get(id)
    if (runtime) {
      this.clearTimers(runtime)
      this.runtimes.delete(id)
    }
    await destroySession(record.sessionToken)

    const accounts = vault.fpnAccounts.filter((a) => a.id !== id)
    const order = vault.fpnOrder.filter((x) => x !== id)
    updateVault({ fpnAccounts: accounts, fpnOrder: order })
    if (this.activeId === id) {
      this.activeId = order[0] ?? accounts[0]?.id ?? null
      updateVault({ fpnActiveId: this.activeId })
      this.pass = null
    }
    persistNow()
    log.info('fpn', `removed account ${maskEmail(record.email)}`)
    this.publish()
    return this.getState()
  }

  /** Makes one account the active exit. */
  async setActiveAccount(id: string): Promise<FpnState> {
    if (!this.record(id)) return this.getState()
    this.activeId = id
    updateVault({ fpnActiveId: id })
    this.pass = null
    this.publish()
    await this.refreshPass(true).catch(() => undefined)
    return this.getState()
  }

  /** Reorders the failover sequence. */
  async setAccountOrder(ids: string[]): Promise<FpnState> {
    const vault = getVault()
    const known = vault.fpnAccounts.map((a) => a.id)
    const order = ids.filter((id) => known.includes(id))
    for (const id of known) if (!order.includes(id)) order.push(id)
    updateVault({ fpnOrder: order })
    persistNow()
    this.publish()
    return this.getState()
  }

  /* ---------------------------------------------------------------- passes */

  /** The bearer credential for the next tunnel, or null when there is none. */
  bearer(): string | null {
    return this.pass?.token ?? null
  }

  userAgent(): string {
    return firefoxHeaders()['User-Agent']
  }

  candidate(): ConnectCandidate | null {
    return this.selector.pick()
  }

  transport(): 'h1' | 'h2' {
    return getSettings().fpnTransport
  }

  onUpstreamFailure(candidate: ConnectCandidate, reason: string): void {
    const avoided = this.selector.noteFailure(candidate, reason)
    if (avoided) {
      log.info('fpn', `avoiding ${candidate.host}:${candidate.port} for 15 min (${reason})`)
      this.publish()
    }
    // A 401/403 on the CONNECT means the pass died early; renew instead of waiting.
    if (/refused with 40[13]/.test(reason)) {
      this.refreshPass(true).catch(() => undefined)
    }
  }

  onUpstreamSuccess(candidate: ConnectCandidate): void {
    const before = this.selector.snapshot()?.address
    this.selector.noteSuccess(candidate)
    if (before !== this.selector.snapshot()?.address) {
      saveSelection(this.selector.snapshot())
      this.publish()
    }
  }

  /** Counts tunnelled bytes so usage is re-read every 512 MiB, not on a timer alone. */
  noteBytes(bytes: number): void {
    const runtime = this.activeId ? this.runtimes.get(this.activeId) : null
    if (!runtime) return
    runtime.bytesSinceCheck += bytes
    if (runtime.bytesSinceCheck >= FPN_DEFAULT_SETTINGS.quotaCheckBytes) {
      runtime.bytesSinceCheck = 0
      this.refreshUsage().catch(() => undefined)
    }
  }

  /** Fetches a proxy pass for the active account, activating or refreshing as needed. */
  async refreshPass(force = false): Promise<ProxyPass | null> {
    const id = this.activeId
    if (!id) return null
    const runtime = this.runtimes.get(id)
    const record = this.record(id)
    if (!runtime || !record) return null

    if (!force && this.pass && this.pass.expiresAtMs - Date.now() > PASS_RENEW_MARGIN_MS) return this.pass

    let accessToken = runtime.tokens.accessToken
    if (tokenNeedsRefresh(record, runtime.tokens)) {
      try {
        const next = await refreshTokens(runtime.tokens)
        runtime.tokens = next
        this.persistTokens(id, next)
        accessToken = next.accessToken
        await registerDevice(record.sessionToken ?? '').catch(() => false)
      } catch (error) {
        runtime.lastError = describeError(error)
        this.schedulePassRetry(TERMINAL_RETRY_MS)
        this.publish()
        log.info('fpn', `token refresh failed (${reasonOf(error)})`)
        return null
      }
    }

    try {
      const pass = await fetchProxyPass(accessToken)
      this.pass = pass
      runtime.pass = pass
      runtime.lastError = null
      registerFpnPass(pass.token)
      log.info('fpn', describePass(pass))
      this.schedulePassRenewal(pass)
      this.publish()
      return pass
    } catch (error) {
      if (error instanceof GuardianError) {
        switch (error.kind) {
          case 'token-invalid': {
            // The access token was revoked or aged out; try a refresh once.
            log.info('fpn', 'guardian rejected the token; refreshing')
            try {
              const next = await refreshTokens(runtime.tokens)
              runtime.tokens = next
              this.persistTokens(id, next)
              const pass = await fetchProxyPass(next.accessToken)
              this.pass = pass
              runtime.pass = pass
              registerFpnPass(pass.token)
              this.schedulePassRenewal(pass)
              this.publish()
              return pass
            } catch (retryError) {
              runtime.lastError = describeError(retryError)
              this.schedulePassRetry(TERMINAL_RETRY_MS)
              this.publish()
              return null
            }
          }
          case 'not-entitled': {
            const ok = await activate(accessToken).catch(() => false)
            if (ok) {
              this.schedulePassRetry(TRANSIENT_RETRY_MS)
              return this.refreshPass(true)
            }
            runtime.lastError = 'not-entitled'
            this.schedulePassRetry(TERMINAL_RETRY_MS)
            this.publish()
            return null
          }
          case 'quota-exceeded': {
            runtime.usageError = 'quota'
            await this.refreshUsage().catch(() => undefined)
            const wait = quotaWaitMs(error, runtime.usage)
            log.info('fpn', `quota exhausted; next attempt in ${Math.round(wait / 1000)}s`)
            this.schedulePassRetry(wait)
            // Another account may still have allowance left.
            this.failOver('exhausted')
            this.publish()
            return null
          }
          case 'region-blocked': {
            runtime.lastError = 'region-blocked'
            this.schedulePassRetry(TERMINAL_RETRY_MS)
            this.publish()
            return null
          }
          default: {
            this.schedulePassRetry(TRANSIENT_RETRY_MS)
            this.publish()
            return null
          }
        }
      }
      runtime.lastError = describeError(error)
      this.schedulePassRetry(TRANSIENT_RETRY_MS)
      this.publish()
      return null
    }
  }

  private persistTokens(id: string, tokens: FxaOAuthTokens): void {
    const vault = getVault()
    const accounts = vault.fpnAccounts.map((a) =>
      a.id === id
        ? { ...a, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, scope: tokens.scope, obtainedAtMs: tokens.obtainedAtMs, expiresInSec: tokens.expiresInSec }
        : a
    )
    updateVault({ fpnAccounts: accounts })
    const runtime = this.runtimes.get(id)
    if (runtime) this.armTokenTimer(id, runtime)
  }

  private schedulePassRenewal(pass: ProxyPass): void {
    const runtime = this.activeId ? this.runtimes.get(this.activeId) : null
    if (!runtime) return
    if (runtime.renewTimer) clearTimeout(runtime.renewTimer)
    const at = passRenewAtMs({ validFromMs: pass.validFromMs, expiresAtMs: pass.expiresAtMs }, Date.now())
    const delay = Math.max(5_000, at - Date.now())
    runtime.renewTimer = setTimeout(() => {
      this.refreshPass(true).catch((error) => log.info('fpn', `scheduled renewal failed (${reasonOf(error)})`))
    }, delay)
    runtime.renewTimer.unref?.()
  }

  private schedulePassRetry(delayMs: number): void {
    const runtime = this.activeId ? this.runtimes.get(this.activeId) : null
    if (!runtime) return
    if (runtime.renewTimer) clearTimeout(runtime.renewTimer)
    runtime.renewTimer = setTimeout(() => {
      this.refreshPass(true).catch(() => undefined)
    }, Math.max(5_000, delayMs))
    runtime.renewTimer.unref?.()
  }

  private armTokenTimer(id: string, runtime: AccountRuntime): void {
    if (runtime.tokenTimer) clearTimeout(runtime.tokenTimer)
    const expiry = tokenExpiryOf(runtime.tokens)
    if (!expiry) return
    const delay = Math.max(30_000, expiry - TOKEN_RENEW_MARGIN_MS - Date.now())
    runtime.tokenTimer = setTimeout(() => {
      this.refreshPass(true).catch(() => undefined)
    }, delay)
    runtime.tokenTimer.unref?.()
    void id
  }

  /** Re-reads the usage headers and triggers a failover when the allowance is nearly gone. */
  async refreshUsage(): Promise<QuotaUsage | null> {
    const id = this.activeId
    if (!id) return null
    const runtime = this.runtimes.get(id)
    if (!runtime) return null
    try {
      const usage = await fetchUsage(runtime.tokens.accessToken)
      runtime.usage = usage
      runtime.usageError = null
      if (usage) {
        const decision = shouldSwitchAccount(usage, getSettings().fpnSwitchThresholdPercent, Date.now())
        if (decision.switch && getSettings().fpnAutoFailover) this.failOver(decision.reason)
      }
      this.publish()
      return usage
    } catch (error) {
      runtime.usageError = describeError(error)
      return null
    }
  }

  /** Moves to the next account in order. Called on exhaustion, threshold or hard failure. */
  private failOver(reason: string): void {
    if (!getSettings().fpnAutoFailover) return
    const vault = getVault()
    const order = vault.fpnOrder.length > 0 ? vault.fpnOrder : vault.fpnAccounts.map((a) => a.id)
    const next = nextAccountId(order, order, this.activeId)
    if (!next || next === this.activeId) {
      log.info('fpn', `no other account to fail over to (${reason})`)
      return
    }
    const previous = this.record(this.activeId)
    this.activeId = next
    updateVault({ fpnActiveId: next })
    this.pass = null
    const target = this.record(next)
    log.info('fpn', `failing over from ${previous ? maskEmail(previous.email) : 'none'} to ${target ? maskEmail(target.email) : next} (${reason})`)
    toast(
      'info',
      L('تغییر حساب خودکار', 'Switched account automatically', 'Hesap otomatik değiştirildi'),
      L(
        `چون سهمیهٔ حساب قبلی رو به پایان است، به ${target ? maskEmail(target.email) : 'حساب بعدی'} سوئیچ شد.`,
        `The previous account is near its limit, so traffic moved to ${target ? maskEmail(target.email) : 'the next account'}.`,
        `Önceki hesabın kotası dolmak üzere, bu yüzden ${target ? maskEmail(target.email) : 'sonraki hesaba'} geçildi.`
      )
    )
    this.refreshPass(true).catch(() => undefined)
    this.publish()
  }

  /** Periodic self-check: renew what is stale, drop what died. */
  private async watchdogTick(): Promise<void> {
    await refreshFirefoxVersion()
    if (!this.activeId) return
    const runtime = this.runtimes.get(this.activeId)
    if (!runtime) return
    const now = Date.now()
    if (!this.pass || this.pass.expiresAtMs - now < PASS_RENEW_MARGIN_MS) {
      await this.refreshPass(true).catch(() => undefined)
    }
    // Usage is a cheap HEAD and is what drives failover, so re-read it every tick.
    await this.refreshUsage().catch(() => undefined)
    void now
    if (quotaExhausted(runtime.usage)) this.failOver('exhausted')
  }

  private clearTimers(runtime: AccountRuntime): void {
    if (runtime.renewTimer) clearTimeout(runtime.renewTimer)
    if (runtime.tokenTimer) clearTimeout(runtime.tokenTimer)
    runtime.renewTimer = null
    runtime.tokenTimer = null
  }

  /* ---------------------------------------------------------------- bridge */

  /** Starts the local bridge and returns its port, so Xray can point at it. */
  async startBridge(): Promise<number> {
    const settings = getSettings()
    if (!this.activeId) throw new FpnEngineError(L('ابتدا یک حساب فایرفاکس اضافه کنید', 'Add a Firefox Account first'))
    if (!this.pass) {
      const pass = await this.refreshPass(true)
      if (!pass) throw new FpnEngineError(L('گذرنامهٔ اتصال از موزیلا گرفته نشد', 'Could not obtain a proxy pass from Mozilla'))
    }
    const list = await getServerList({})
    if (list && list.candidates.length > 0) {
      this.candidates = list.candidates
      this.selector.setCandidates(list.candidates)
      this.state = { ...this.state, serverListFetchedAtMs: list.fetchedAtMs }
    }
    if (this.candidates.length === 0) {
      throw new FpnEngineError(L('فهرست سرورهای موزیلا در دسترس نیست', "Mozilla's server list is unavailable"))
    }

    // 'fastest' needs a measurement, which needs a pass — so run it before the bridge opens.
    if (settings.fpnCountry.toLowerCase() === FPN_FASTEST) {
      await this.measureLocations().catch(() => undefined)
    }

    if (this.bridge?.listening) return this.bridge.port ?? settings.fpnBridgePort
    const bridge = new FpnBridge(this, settings.fpnBridgePort)
    this.bridge = bridge
    const port = await bridge.start()
    bridge.warmSpares(this.candidate() ?? this.candidates[0])
    this.publish()
    return port
  }

  /** Stops the bridge; called when the tunnel goes down. */
  async stopBridge(): Promise<void> {
    const bridge = this.bridge
    this.bridge = null
    if (bridge) await bridge.stop()
    this.pass = null
    this.publish()
  }

  /** Re-reads the fleet, optionally ignoring the cache. */
  async refreshServers(force: boolean): Promise<FpnState> {
    const list = await getServerList({ force })
    if (list) {
      this.candidates = list.candidates
      this.selector.setCandidates(list.candidates)
      this.state = { ...this.state, serverListFetchedAtMs: list.fetchedAtMs }
    }
    this.publish()
    return this.getState()
  }

  /** Speed-tests every location and pins the fastest one. */
  async measureLocations(): Promise<FpnPing[]> {
    const bridge = this.bridge
    if (!bridge) return []
    if (!this.pass) {
      const pass = await this.refreshPass(true)
      if (!pass) return []
    }
    this.state = { ...this.state, pinging: true }
    this.publish()
    const targets = candidatesFor(this.candidates, getSettings().fpnCountry === FPN_FASTEST ? '' : getSettings().fpnCountry)
    try {
      const results = await bridge.pingLocations(targets.length > 0 ? targets : this.candidates, (done, total) => {
        log.info('fpn', `speed test ${done}/${total}`)
      })
      const pings: FpnPing[] = []
      const seen = new Set<string>()
      const probed = targets.length > 0 ? targets : this.candidates
      for (const candidate of probed) {
        if (seen.has(candidate.countryCode)) continue
        seen.add(candidate.countryCode)
        const latency = results.get(candidate.countryCode)
        pings.push({
          code: candidate.countryCode,
          name: candidate.countryName,
          city: candidate.cityName,
          host: candidate.host,
          recommended: candidate.recommended,
          latencyMs: latency ?? null,
          error: latency === undefined ? 'no answer' : null
        })
      }
      pings.sort((a, b) => (a.latencyMs ?? Number.POSITIVE_INFINITY) - (b.latencyMs ?? Number.POSITIVE_INFINITY))
      this.state = { ...this.state, pings, pinging: false }

      const winnerCode = pings.find((p) => p.latencyMs !== null)?.code
      const winner = winnerCode ? this.candidates.find((c) => c.countryCode === winnerCode) : null
      if (winner) {
        this.selector.force(winner)
        saveSelection(this.selector.snapshot())
        log.info('fpn', `fastest location: ${winner.countryName} (${winnerCode})`)
      }
      this.publish()
      return pings
    } catch (error) {
      this.state = { ...this.state, pinging: false }
      this.publish()
      log.info('fpn', `speed test failed (${reasonOf(error)})`)
      return []
    }
  }

  /* --------------------------------------------------------------- backups */

  /** Exports the accounts and settings to a file the user can move to another machine. */
  buildBackup(): string {
    const vault = getVault()
    return JSON.stringify(
      {
        naxlo: 'fpn-backup',
        version: 1,
        createdAtMs: Date.now(),
        accounts: vault.fpnAccounts.map((a) => ({
          id: a.id,
          email: a.email,
          uid: a.uid,
          accessToken: a.accessToken,
          refreshToken: a.refreshToken,
          scope: a.scope,
          obtainedAtMs: a.obtainedAtMs,
          expiresInSec: a.expiresInSec,
          sessionToken: a.sessionToken,
          keyFetchToken: a.keyFetchToken,
          createdAtMs: a.createdAtMs
        })),
        order: vault.fpnOrder,
        activeId: vault.fpnActiveId,
        settings: {
          fpnCountry: getSettings().fpnCountry,
          fpnTransport: getSettings().fpnTransport,
          fpnSwitchThresholdPercent: getSettings().fpnSwitchThresholdPercent,
          fpnAutoFailover: getSettings().fpnAutoFailover,
          fpnBridgePort: getSettings().fpnBridgePort
        },
        selection: this.selector.snapshot()
      },
      null,
      2
    )
  }

  /** Merges a backup into the vault. Existing accounts with the same id are replaced. */
  importBackup(json: string): { added: number; replaced: number } {
    const parsed = JSON.parse(json) as Record<string, unknown>
    if (parsed.naxlo !== 'fpn-backup') throw new FpnEngineError(L('فایل پشتیبان معتبر نیست', 'Not a Naxlo FPN backup file'))
    const incoming = parsed.accounts
    if (!Array.isArray(incoming)) throw new FpnEngineError(L('فایل پشتیبان حسابی ندارد', 'The backup contains no accounts'))

    const vault = getVault()
    const accounts = [...vault.fpnAccounts]
    const order = [...vault.fpnOrder]
    let added = 0
    let replaced = 0

    for (const item of incoming) {
      if (!item || typeof item !== 'object') continue
      const raw = item as Partial<FpnAccountRecord>
      if (typeof raw.email !== 'string' || typeof raw.accessToken !== 'string') continue
      if (typeof raw.refreshToken !== 'string') continue
      const id = typeof raw.id === 'string' && raw.id ? raw.id : accountKeyId(raw.uid ?? '', raw.email)
      const record: FpnAccountRecord = {
        id,
        email: raw.email.toLowerCase(),
        canonicalEmail: typeof raw.canonicalEmail === 'string' ? raw.canonicalEmail : undefined,
        uid: typeof raw.uid === 'string' ? raw.uid : undefined,
        accessToken: raw.accessToken,
        refreshToken: raw.refreshToken,
        scope: typeof raw.scope === 'string' && raw.scope ? raw.scope : FXA_SCOPE,
        obtainedAtMs: typeof raw.obtainedAtMs === 'number' ? raw.obtainedAtMs : Date.now(),
        expiresInSec: typeof raw.expiresInSec === 'number' ? raw.expiresInSec : 0,
        sessionToken: typeof raw.sessionToken === 'string' ? raw.sessionToken : undefined,
        keyFetchToken: typeof raw.keyFetchToken === 'string' ? raw.keyFetchToken : undefined,
        createdAtMs: typeof raw.createdAtMs === 'number' ? raw.createdAtMs : Date.now()
      }
      const at = accounts.findIndex((a) => a.id === id)
      if (at >= 0) {
        accounts[at] = record
        replaced++
      } else {
        accounts.push(record)
        added++
      }
      if (!order.includes(id)) order.push(id)
      this.adopt(record)
    }

    updateVault({ fpnAccounts: accounts, fpnOrder: order })
    if (!this.activeId) {
      this.activeId = order[0] ?? null
      updateVault({ fpnActiveId: this.activeId })
    }
    const selection = parsed.selection
    if (selection && typeof selection === 'object') {
      const candidate = selection as { address?: string; countryCode?: string; cityName?: string }
      if (typeof candidate.address === 'string') {
        this.selector.restore({
          address: candidate.address,
          countryCode: candidate.countryCode ?? '',
          cityName: candidate.cityName ?? '',
          savedAtMs: Date.now()
        })
        saveSelection(this.selector.snapshot())
      }
    }
    persistNow()
    this.publish()
    return { added, replaced }
  }

  /* --------------------------------------------------------------- helpers */

  private failSignIn(message: LString, keepPending = false): FpnState {
    if (!keepPending) this.pending = null
    this.notice = message.en
    this.publish()
    toast('error', L('ورود ناموفق', 'Sign-in failed', 'Giriş başarısız'), message)
    return this.getState()
  }

  /** Cancels an in-progress sign-in. */
  cancelSignIn(): void {
    this.pending = null
    this.notice = null
    this.publish()
  }
}

/** A failure the caller can show as-is. */
export class FpnEngineError extends Error {
  readonly label: LString
  constructor(label: LString) {
    super(label.en)
    this.name = 'FpnEngineError'
    this.label = label
  }
}

/* ------------------------------------------------------------------ helpers */

function tokenExpiryOf(tokens: FxaOAuthTokens): number | null {
  if (!tokens.expiresInSec || tokens.expiresInSec <= 0) return null
  return tokens.obtainedAtMs + tokens.expiresInSec * 1000
}

function tokenExpiryMs(record: FpnAccountRecord): number | null {
  if (!record.expiresInSec || record.expiresInSec <= 0) return null
  return record.obtainedAtMs + record.expiresInSec * 1000
}

/** `true` when the access token is within its renewal margin, or its expiry is unknown. */
function tokenNeedsRefresh(record: FpnAccountRecord, tokens: FxaOAuthTokens): boolean {
  const expiry = tokenExpiryOf(tokens) ?? tokenExpiryMs(record)
  if (!expiry) return true
  return expiry - Date.now() < TOKEN_RENEW_MARGIN_MS
}

/** Which second factor a step implies. */
function guessCodeKind(step: FxaStep): 'email' | 'totp' | 'unblock' {
  if (step === 'need-totp') return 'totp'
  if (step === 'need-unblock-code') return 'unblock'
  return 'email'
}

function signInErrorMessage(error: unknown): LString {
  if (error instanceof FxaError) {
    switch (describeFxaError(error)) {
      case 'unknown-account':
        return L('ایمیل یا گذرواژه اشتباه است', 'That email or password is not recognised', 'E-posta veya parola tanınmadı')
      case 'blocked':
        return L('ورود مسدود شد؛ کد رفع مسدودی ایمیل شد', 'Sign-in blocked; an unblock code was emailed', 'Giriş engellendi; engel kaldırma kodu e-postalandı')
      case 'invalid-token':
        return L('نشست نامعتبر است؛ دوباره وارد شوید', 'The session is no longer valid; please sign in again', 'Oturum geçersiz; lütfen yeniden giriş yapın')
      default:
        return L('ورود ناموفق بود', 'Sign-in failed', 'Giriş başarısız')
    }
  }
  if (error instanceof NetworkError) return networkErrorMessage(error)
  if (error instanceof FpnEngineError) return error.label
  return L('ورود ناموفق بود', 'Sign-in failed', 'Giriş başarısız')
}

function describeError(error: unknown): string {
  if (error instanceof GuardianError) return error.kind
  if (error instanceof FxaError) return describeFxaError(error)
  if (error instanceof NetworkError) return error.kind
  return error instanceof Error ? error.name : 'error'
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * The exit that last worked, persisted in the vault.
 *
 * Without it a restart re-shuffles onto whatever server comes first in the list, which may
 * be slower or less healthy than the one the client had already settled on.
 */
function saveSelection(state: SelectionState | null): void {
  updateVault({ fpnSelection: state })
}

function loadSelection(): SelectionState | null {
  return getVault().fpnSelection ?? null
}

/** The monthly allowance, exported so the UI can label it without a second constant. */
export const FPN_QUOTA_TOTAL_BYTES = QUOTA_TOTAL_BYTES

/** How long the fleet is cached, exported for the "last updated" label. */
export const FPN_SERVERLIST_TTL_MS = SERVERLIST_TTL_MS

/** The single engine instance. */
export const fpn = new FpnEngine()
