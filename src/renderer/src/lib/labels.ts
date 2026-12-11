/**
 * Protocol / transport labels (protocol names are language-neutral; the
 * transport-security description is bilingual).
 */
import type { LString } from '@shared/i18n'
import type { ProfileChangeKey, SecurityType } from '@shared/bridge'
import type { MsgKey } from './i18n'

export const SECURITY_LABEL: Record<SecurityType, LString> = {
  none: { fa: 'بدون لایهٔ امنیتی', en: 'No transport security' },
  tls: { fa: 'TLS', en: 'TLS' },
  reality: { fa: 'REALITY', en: 'REALITY' },
  xtls: { fa: 'XTLS', en: 'XTLS' }
}

export const ROUTE_MODE_KEY = {
  'all-proxy': 'routeAllProxy',
  'iran-direct': 'routeIranDirect',
  'lan-direct': 'routeLanDirect'
} as const

/**
 * How a profile describes each setting it changes, in the confirmation copy.
 * Reuses the labels the Settings page already shows, so a change is named the
 * same way in both places.
 */
export const PROFILE_CHANGE_LABEL: Record<ProfileChangeKey, MsgKey> = {
  socksPort: 'socksPort',
  httpPort: 'httpPort',
  listenAddress: 'listenAddressField',
  applySystemProxy: 'applySystemProxy',
  connectionMode: 'connectionModeLabel',
  routeMode: 'routeModeLabel',
  blockAds: 'blockAds',
  muxEnabled: 'mux',
  muxConcurrency: 'mux',
  allowInsecure: 'allowInsecure',
  testUrl: 'testUrlLabel',
  autoFailover: 'autoFailover',
  theme: 'themeField',
  accent: 'accentField'
}

/** Latest-release page: the Rust edition has no self-updater, so both About
 *  and Settings point here instead. */
export const RELEASES_URL = 'https://github.com/Manixpcshot/Naxlo-tun/releases/latest'
