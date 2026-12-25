/**
 * Encrypted vault.
 *
 * Holds everything that identifies the user's service: the subscription URL,
 * the parsed server list and the last selection. On Windows this is protected
 * with Electron's `safeStorage` (DPAPI — bound to the user account). When the
 * platform keystore is unavailable we fall back to AES-256-GCM with a key
 * derived from machine-local material; that fallback is *obfuscation*, and the
 * UI says so explicitly.
 *
 * The vault file is written with 0600 permissions and the raw payload is never
 * logged, printed or handed to the renderer as-is.
 */
import { app, safeStorage } from 'electron'
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  chmodSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  timingSafeEqual
} from 'node:crypto'
import { networkInterfaces, hostname, userInfo } from 'node:os'
import { log } from './logger'
import { registerSecret } from './redact'
import { bumpServers } from '../state'
import type { ServerConfig, StatsPayload, StoredSubscription } from '../../shared/types'
import { FXA_SCOPE, type FpnAccountRecord } from '../../shared/fpn'
import type { SelectionState } from './fpn/selection'
import { accountKeyId } from './fpn/crypto'
import { stableId } from './ids'

const SCOPE = 'vault'
const VAULT_VERSION = 2
const APP_SALT = 'naxlo::vault::v2::sodium-chloride'

export interface VaultPayload {
  /** Legacy single-subscription fields, kept only to migrate old vaults. */
  subscriptionUrl: string | null
  subscriptionName: string | null
  subscriptions: StoredSubscription[]
  servers: ServerConfig[]
  /** Server ids pinned to the top of their list. */
  pinned: string[]
  selectedServerId: string | null
  lastConnectedAt: number | null
  lastUpdatedAt: number | null
  /** Usage statistics (sessions + speed samples); capped, non-secret. */
  stats: StatsPayload
  /** Stored Firefox Accounts for the Mozilla VPN (FPN) exit. */
  fpnAccounts: FpnAccountRecord[]
  /** Account ids in failover order; the first usable one is active. */
  fpnOrder: string[]
  /** The account currently carrying traffic. */
  fpnActiveId: string | null
  /** The Fastly endpoint that last worked, so a restart keeps using it. */
  fpnSelection: SelectionState | null
}

type Alg = 'safeStorage' | 'aes-256-gcm'

interface VaultFile {
  v: number
  alg: Alg
  data: string
  iv?: string
  tag?: string
}

let payload: VaultPayload = {
  subscriptionUrl: null,
  subscriptionName: null,
  subscriptions: [],
  servers: [],
  pinned: [],
  selectedServerId: null,
  fpnAccounts: [],
  fpnOrder: [],
  fpnActiveId: null,
  fpnSelection: null,
  lastConnectedAt: null,
  lastUpdatedAt: null,
  stats: { sessions: [], speed: [] }
}

let filePath = ''
let fallbackKey: Buffer | null = null
let dirty = false
let flushTimer: NodeJS.Timeout | null = null

function file(): string {
  if (!filePath) filePath = join(app.getPath('userData'), 'vault.bin')
  return filePath
}

export function vaultEncryptionKind(): Alg | 'none' {
  if (safeStorage.isEncryptionAvailable()) return 'safeStorage'
  return machineKey() ? 'aes-256-gcm' : 'none'
}

function machineKey(): Buffer | null {
  if (fallbackKey) return fallbackKey
  try {
    const ifaces = networkInterfaces()
    const mac = Object.values(ifaces)
      .flat()
      .find((i) => i && !i.internal && i.mac && i.mac !== '00:00:00:00:00:00')?.mac
    let user = 'user'
    try {
      user = userInfo().username
    } catch {
      /* some sandboxes forbid this */
    }
    const material = `${hostname()}|${mac ?? 'no-mac'}|${user}|${app.getPath('userData')}`
    fallbackKey = scryptSync(material, APP_SALT, 32)
    return fallbackKey
  } catch (err) {
    log.warn(SCOPE, 'could not derive fallback key', err)
    return null
  }
}

function encrypt(json: string): VaultFile | null {
  if (safeStorage.isEncryptionAvailable()) {
    try {
      return { v: VAULT_VERSION, alg: 'safeStorage', data: safeStorage.encryptString(json).toString('base64') }
    } catch (err) {
      log.warn(SCOPE, 'safeStorage encryption failed, trying fallback', err)
    }
  }
  const key = machineKey()
  if (!key) return null
  try {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const enc = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()])
    return {
      v: VAULT_VERSION,
      alg: 'aes-256-gcm',
      data: enc.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64')
    }
  } catch (err) {
    log.error(SCOPE, 'fallback encryption failed', err)
    return null
  }
}

function decrypt(vaultFile: VaultFile): string | null {
  try {
    if (vaultFile.alg === 'safeStorage' && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(vaultFile.data, 'base64'))
    }
    if (vaultFile.alg === 'aes-256-gcm' && vaultFile.iv && vaultFile.tag) {
      const key = machineKey()
      if (!key) return null
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(vaultFile.iv, 'base64'))
      decipher.setAuthTag(Buffer.from(vaultFile.tag, 'base64'))
      return Buffer.concat([
        decipher.update(Buffer.from(vaultFile.data, 'base64')),
        decipher.final()
      ]).toString('utf8')
    }
  } catch (err) {
    log.error(SCOPE, 'vault decryption failed', err)
  }
  return null
}

/** Teach the redactor about every secret currently held in memory. */
/**
 * The live Guardian proxy pass. It is never stored — only rotated in memory — but it is a
 * bearer credential, so the redactor must know it before any log line can carry it.
 */
let fpnPassToken = ''

/** Publishes the current proxy pass to the redactor. */
export function registerFpnPass(token: string | null): void {
  if (!token) return
  fpnPassToken = token
  registerSecret(token, 'fpn-pass')
}

function armRedaction(): void {
  if (payload.subscriptionUrl) registerSecret(payload.subscriptionUrl, 'subscription')
  for (const sub of payload.subscriptions) registerSecret(sub.url, 'subscription')
  try {
    const u = payload.subscriptionUrl ? new URL(payload.subscriptionUrl) : null
    if (u) {
      registerSecret(u.pathname.replace(/^\//, ''), 'sub-path')
      if (u.search) registerSecret(u.search.slice(1), 'sub-query')
    }
  } catch {
    /* not a URL */
  }
  for (const s of payload.servers) {
    registerSecret(s.credential, 'credential')
    if (s.pbk) registerSecret(s.pbk, 'pbk')
    if (s.sid) registerSecret(s.sid, 'sid')
    if (s.quicKey) registerSecret(s.quicKey, 'quic-key')
    if (s.raw) registerSecret(s.raw, 'link')
    registerSecret(s.address, 'address')
  }
  for (const account of payload.fpnAccounts) {
    // A Firefox Account carries four bearer credentials; none may reach a log or a toast.
    if (account.accessToken) registerSecret(account.accessToken, 'fpn-access')
    if (account.refreshToken) registerSecret(account.refreshToken, 'fpn-refresh')
    if (account.sessionToken) registerSecret(account.sessionToken, 'fpn-session')
    if (account.keyFetchToken) registerSecret(account.keyFetchToken, 'fpn-keyfetch')
    if (account.password) registerSecret(account.password, 'fpn-password')
    if (account.email) registerSecret(account.email, 'fpn-email')
  }
  if (fpnPassToken) registerSecret(fpnPassToken, 'fpn-pass')
}

/**
 * Vaults written before 1.2.0 stored a single subscription URL. Lift it into
 * the multi-subscription list and re-attach its servers, so upgrading users
 * keep everything (name falls back to null → the UI shows the URL host).
 */
function migrateLegacySubscription(): void {
  if (payload.subscriptions.length > 0 || !payload.subscriptionUrl) return
  const id = stableId(payload.subscriptionUrl)
  payload.subscriptions = [
    {
      id,
      url: payload.subscriptionUrl,
      name: payload.subscriptionName,
      userinfo: null,
      updatedAt: payload.lastUpdatedAt,
      lastError: null
    }
  ]
  for (const server of payload.servers) {
    if (server.source === 'subscription' && !server.subscriptionId) server.subscriptionId = id
  }
  log.info(SCOPE, 'migrated legacy single-subscription vault to the multi-subscription list')
}

/** Defensive merge for vaults written before the stats section existed. */
function sanitizeStats(value: unknown): StatsPayload {
  const raw = (value ?? {}) as Partial<StatsPayload>
  const sessions = Array.isArray(raw.sessions)
    ? raw.sessions
        .filter((s) => s && typeof s.serverId === 'string' && typeof s.startedAt === 'number')
        // Sessions recorded before 1.20.3 carry no volume: read them as zero
        // instead of leaking `undefined` into the aggregation maths.
        .map((s) => ({
          ...s,
          upBytes: Number.isFinite(s.upBytes as number) ? Math.max(0, Number(s.upBytes)) : 0,
          downBytes: Number.isFinite(s.downBytes as number) ? Math.max(0, Number(s.downBytes)) : 0,
          trafficSource: s.trafficSource === 'core' || s.trafficSource === 'iface' ? s.trafficSource : null
        }))
    : []
  const speed = Array.isArray(raw.speed)
    ? raw.speed.filter((s) => s && typeof s.at === 'number' && typeof s.mbps === 'number')
    : []
  return { sessions, speed }
}

/** How many Firefox Accounts may be stored. Failover needs a few, not hundreds. */
const FPN_ACCOUNT_CAP = 8

/**
 * Rebuilds stored Firefox Accounts from disk.
 *
 * Anything missing an email or a token pair is dropped rather than half-loaded: an
 * account that cannot mint a pass would only surface later, as a confusing failure.
 */
function sanitizeFpnAccounts(value: unknown): FpnAccountRecord[] {
  if (!Array.isArray(value)) return []
  const out: FpnAccountRecord[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const raw = item as Partial<FpnAccountRecord>
    if (typeof raw.email !== 'string' || !raw.email.includes('@')) continue
    if (typeof raw.accessToken !== 'string' || !raw.accessToken) continue
    if (typeof raw.refreshToken !== 'string' || !raw.refreshToken) continue
    const email = raw.email.trim().toLowerCase()
    out.push({
      id: typeof raw.id === 'string' && raw.id ? raw.id : accountKeyId(raw.uid ?? '', email),
      email,
      canonicalEmail: typeof raw.canonicalEmail === 'string' ? raw.canonicalEmail : undefined,
      uid: typeof raw.uid === 'string' && raw.uid ? raw.uid : undefined,
      accessToken: raw.accessToken,
      refreshToken: raw.refreshToken,
      scope: typeof raw.scope === 'string' && raw.scope ? raw.scope : FXA_SCOPE,
      obtainedAtMs: typeof raw.obtainedAtMs === 'number' ? raw.obtainedAtMs : Date.now(),
      expiresInSec: typeof raw.expiresInSec === 'number' ? raw.expiresInSec : 0,
      sessionToken: typeof raw.sessionToken === 'string' ? raw.sessionToken : undefined,
      keyFetchToken: typeof raw.keyFetchToken === 'string' ? raw.keyFetchToken : undefined,
      createdAtMs: typeof raw.createdAtMs === 'number' ? raw.createdAtMs : Date.now(),
      password: typeof raw.password === 'string' && raw.password ? raw.password : undefined
    })
  }
  return out.slice(0, FPN_ACCOUNT_CAP)
}

/** Rebuilds the persisted exit choice, dropping anything malformed. */
function sanitizeFpnSelection(value: unknown): SelectionState | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<SelectionState>
  if (typeof raw.address !== 'string' || !raw.address.includes(':')) return null
  return {
    address: raw.address,
    countryCode: typeof raw.countryCode === 'string' ? raw.countryCode : '',
    cityName: typeof raw.cityName === 'string' ? raw.cityName : '',
    savedAtMs: typeof raw.savedAtMs === 'number' ? raw.savedAtMs : Date.now()
  }
}

export function loadVault(): VaultPayload {
  try {
    if (existsSync(file())) {
      const raw = readFileSync(file(), 'utf8')
      const parsed = JSON.parse(raw) as VaultFile
      if (!parsed || typeof parsed !== 'object') throw new Error('malformed vault')
      const json = decrypt(parsed)
      if (json) {
        const data = JSON.parse(json) as Partial<VaultPayload>
        payload = {
          subscriptionUrl: typeof data.subscriptionUrl === 'string' ? data.subscriptionUrl : null,
          subscriptions: Array.isArray(data.subscriptions)
            ? (data.subscriptions as StoredSubscription[])
            : [],
          subscriptionName: typeof data.subscriptionName === 'string' ? data.subscriptionName : null,
          servers: Array.isArray(data.servers) ? (data.servers as ServerConfig[]) : [],
          pinned: Array.isArray(data.pinned) ? (data.pinned as string[]) : [],
          selectedServerId: data.selectedServerId ?? null,
          lastConnectedAt: data.lastConnectedAt ?? null,
          lastUpdatedAt: data.lastUpdatedAt ?? null,
          stats: sanitizeStats(data.stats),
          fpnAccounts: sanitizeFpnAccounts(data.fpnAccounts),
          fpnOrder: Array.isArray(data.fpnOrder)
            ? (data.fpnOrder as unknown[]).filter((id): id is string => typeof id === 'string')
            : [],
          fpnActiveId: typeof data.fpnActiveId === 'string' ? data.fpnActiveId : null,
          fpnSelection: sanitizeFpnSelection(data.fpnSelection)
        }
      } else {
        log.warn(SCOPE, 'vault could not be decrypted; starting empty')
      }
    }
  } catch (err) {
    log.error(SCOPE, 'vault load failed', err)
  }
  migrateLegacySubscription()
  armRedaction()
  log.info(
    SCOPE,
    `vault loaded (servers=${payload.servers.length}, subscriptions=${payload.subscriptions.length}, fpn=${payload.fpnAccounts.length}, protection=${vaultEncryptionKind()})`
  )
  return payload
}

export function getVault(): VaultPayload {
  return payload
}

export function updateVault(patch: Partial<VaultPayload>): VaultPayload {
  payload = { ...payload, ...patch }
  armRedaction()
  schedulePersist()
  if (patch.servers || patch.selectedServerId !== undefined) bumpServers()
  return payload
}

/** Replace the server list (used by subscription refresh / imports). */
export function replaceServers(servers: ServerConfig[]): void {
  payload.servers = servers
  if (payload.selectedServerId && !servers.some((s) => s.id === payload.selectedServerId)) {
    payload.selectedServerId = servers.find((s) => s.supported)?.id ?? servers[0]?.id ?? null
  }
  armRedaction()
  schedulePersist()
  bumpServers()
}

function schedulePersist(): void {
  dirty = true
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    if (dirty) persistNow()
  }, 250)
}

export function persistNow(): void {
  dirty = false
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
  try {
    const json = JSON.stringify(payload)
    const encrypted = encrypt(json)
    const target = file()
    mkdirSync(dirname(target), { recursive: true })
    if (!encrypted) {
      log.error(SCOPE, 'no encryption backend available; refusing to write plaintext secrets')
      return
    }
    const tmp = `${target}.tmp`
    writeFileSync(tmp, JSON.stringify(encrypted), { encoding: 'utf8', mode: 0o600 })
    try {
      chmodSync(tmp, 0o600)
    } catch {
      /* best effort on non-POSIX */
    }
    renameSync(tmp, target)
  } catch (err) {
    log.error(SCOPE, 'vault persist failed', err)
  }
}

export function wipeVault(): void {
  // Usage stats are historical (non-secret) and survive a subscription wipe;
  // the stats page has its own explicit clear action.
  const stats = payload.stats
  payload = {
    subscriptionUrl: null,
    subscriptionName: null,
    subscriptions: [],
    servers: [],
    pinned: [],
    selectedServerId: null,
    lastConnectedAt: null,
    lastUpdatedAt: null,
    stats,
    fpnAccounts: [],
    fpnOrder: [],
    fpnActiveId: null,
    fpnSelection: null
  }
  try {
    if (existsSync(file())) rmSync(file())
  } catch (err) {
    log.error(SCOPE, 'vault wipe failed', err)
  }
  persistNow()
}

/** Constant-time-ish helper used by the reveal endpoint. */
export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}
