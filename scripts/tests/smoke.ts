/**
 * Naxlo smoke tests.
 *
 * These run without Electron: the parser and the Xray config builder are pure
 * modules, so a plain Node runner is enough to catch regressions in the two
 * pieces that matter most (link parsing + generated outbound config).
 *
 * Run with: `npm test` (see scripts/run-tests.mjs).
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { extractLinks, parseProxyLink, tryDecodeBase64 } from '../../src/main/lib/parseConfig'
import {
  API_INBOUND_TAG,
  API_OUTBOUND_TAG,
  buildXrayConfig,
  trafficInboundTags,
  validateConfig
} from '../../src/main/lib/xray/config'
import {
  bytesPerSecond,
  countersDelta,
  createGrpcDeframer,
  decodeStatList,
  decodeVarint,
  encodeQueryStatsRequest,
  encodeVarint,
  frameGrpcMessage,
  isCountedInterface,
  parseCounterName,
  parseNetstatE,
  parseNetstatIb,
  parseProcNetDev,
  sumInboundCounters,
  sumInterfaces
} from '../../src/shared/traffic'
import {
  candidatePorts,
  describeHolders,
  isSafeToKill,
  mergeHolders,
  parseLsofFields,
  parseNetstatAno,
  parseProcNetTcpInodes,
  parseTasklistCsv
} from '../../src/shared/ports'
import { pickSizeMb, steadyMbps, tele2SizeMb, SPEED_LADDER_MB } from '../../src/shared/speed'
import { fa, minutesLabel, setFormatLocale } from '../../src/renderer/src/lib/format'
import { DEFAULT_SETTINGS } from '../../src/shared/types'
import { languageFromLocale } from '../../src/shared/i18n'
import { maskAddress, maskIp, maskMiddle, maskUrl } from '../../src/shared/mask'
import { redact, registerSecret } from '../../src/main/lib/redact'
import { parseProfileTitle, parseSubscriptionUserinfo } from '../../src/main/lib/submeta'
import {
  crc32Buf,
  decodeSubscriptionBytes,
  extractFromZip,
  fileNameOf,
  isZipBuffer,
  zipCryptoEncrypt,
  zipNeedsPassword,
  zipUsesAes
} from '../../src/main/lib/fileImport'
import { WINTUN_VERSION, WINTUN_ZIP_SHA256, WINTUN_ZIP_URL } from '../../src/main/lib/xray/wintun'
import { GEO_FILES, GEOIP_URL, GEOSITE_URL, geoAssetLocation, needsGeoAssets } from '../../src/main/lib/xray/geo'
import { strToU8, zipSync } from 'fflate'
import { pickBestServer } from '../../src/main/lib/autoselect'
import { inspectLink, LINK_NETWORK_ALIASES, LINK_SECURITY_ALIASES } from '../../src/shared/linkcheck'
import { aggregateStats, summarizeToday } from '../../src/shared/stats'
import {
  assetForPlatform,
  compareVersions,
  isNewer,
  markdownToText,
  normaliseVersion,
  notesToText,
  pickRelease,
  releaseNotesSection,
  toReleaseSummaries,
  UPDATE_CHANNELS,
  UPDATE_CHECK_INTERVAL_MS,
  type ReleaseSummary
} from '../../src/shared/update'
import type { SessionStat, SpeedSample } from '../../src/shared/types'
import type { ServerConfig } from '../../src/shared/types'

let passed = 0
const failures: string[] = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    passed++
  } catch (error) {
    failures.push(`${name}: ${(error as Error).message}`)
  }
}

/* ---------------------------------------------------------------- parsing */

const VLESS_TLS_WS =
  'vless://1b6e8c2a-4f3d-4a5b-9c1e-7d2f8a6b5c4d@example.server.com:443?encryption=none&security=tls&type=ws&host=cdn.example.com&path=%2Fws&fp=chrome&sni=cdn.example.com&alpn=h2,http%2F1.1#%D8%B3%D8%B1%D9%88%D8%B1%20%D8%A7%D9%88%D9%84'

const VLESS_REALITY =
  'vless://aaaa1111-2222-3333-4444-555566667777@1.2.3.4:2053?security=reality&type=tcp&pbk=SbVKOEMjK0sIlbwg4TIBgHoBac6VblXYYz1n6UZ8XgU&sid=6ba85179&fp=chrome&sni=www.microsoft.com&spx=%2F&sni2=&flow=xtls-rprx-vision#Reality-TE'

test('file import: decodes raw link lists and base64 payloads', () => {
  const raw = 'vless://abc@1.2.3.4:443?security=reality#DE\ntrojan://pw@5.6.7.8:443'
  assert.equal(decodeSubscriptionBytes(Buffer.from(raw, 'utf8')), raw)
  const b64 = Buffer.from(raw, 'utf8').toString('base64')
  assert.equal(decodeSubscriptionBytes(Buffer.from(b64, 'utf8')), raw)
})

test('file import: zip detection helpers', () => {
  const text = Buffer.from('hello', 'utf8')
  assert.equal(isZipBuffer(text), false)
  assert.equal(zipNeedsPassword(text), false)
  const local = Buffer.from([0x50, 0x4b, 0x03, 0x04])
  assert.equal(isZipBuffer(local), true)
  const central = Buffer.alloc(50)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(0x0001, 8) // general purpose flag: encrypted
  central.writeUInt16LE(0, 10) // method: deflate
  assert.equal(zipNeedsPassword(Buffer.concat([local, central])), true)
  const aes = Buffer.alloc(50)
  aes.writeUInt32LE(0x02014b50, 0)
  aes.writeUInt16LE(0x0001, 8)
  aes.writeUInt16LE(99, 10) // method 99 = WinZip AES
  assert.equal(zipUsesAes(Buffer.concat([local, aes])), true)
})

test('file import: extracts text from a plain zip', () => {
  const raw = 'vless://abc@1.2.3.4:443#DE'
  const zip = Buffer.from(zipSync({ 'configs.txt': strToU8(raw) }))
  assert.equal(isZipBuffer(zip), true)
  assert.equal(zipNeedsPassword(zip), false)
  const out = extractFromZip(zip)
  assert.equal(out.data.toString('utf8'), raw)
})

test('file import: decrypts a ZipCrypto password-protected zip', () => {
  const content = Buffer.from('trojan://pw@9.9.9.9:443#TR', 'utf8')
  const password = 'naxlo-test'
  const crc = crc32Buf(content)
  const enc = zipCryptoEncrypt(content, password, (crc >>> 24) & 0xff)
  const name = Buffer.from('subs.txt', 'utf8')

  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(1, 6) // encrypted flag
  local.writeUInt16LE(0, 8) // method: stored
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(enc.length, 18)
  local.writeUInt32LE(content.length, 22)
  local.writeUInt16LE(name.length, 26)

  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(1, 8)
  central.writeUInt16LE(0, 10)
  central.writeUInt32LE(crc, 16)
  central.writeUInt32LE(enc.length, 20)
  central.writeUInt32LE(content.length, 24)
  central.writeUInt16LE(name.length, 28)

  const localSize = 30 + name.length + enc.length
  const centralSize = 46 + name.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(localSize, 16)

  const zip = Buffer.concat([local, name, enc, central, name, eocd])
  assert.equal(zipNeedsPassword(zip), true)
  assert.throws(() => extractFromZip(zip), (e: unknown) => (e as Error).name === 'FilePasswordRequired')
  const out = extractFromZip(zip, password)
  assert.equal(out.data.toString('utf8'), content.toString('utf8'))
  assert.throws(() => extractFromZip(zip, 'wrong-pass'), (e: unknown) => (e as Error).name === 'FilePasswordWrong')
})

test('file import: file name extraction handles windows paths', () => {
  assert.equal(fileNameOf('C:\\Users\\x\\configs.txt'), 'configs.txt')
  assert.equal(fileNameOf('/home/x/subs/my-file.zip'), 'my-file.zip')
})

test('parses a VLESS + TLS + WebSocket link', () => {
  const parsed = parseProxyLink(VLESS_TLS_WS)
  assert.ok(parsed, 'link should parse')
  const s = parsed.server
  assert.equal(s.protocol, 'vless')
  assert.equal(s.supported, true)
  assert.equal(s.address, 'example.server.com')
  assert.equal(s.port, 443)
  assert.equal(s.credential, '1b6e8c2a-4f3d-4a5b-9c1e-7d2f8a6b5c4d')
  assert.equal(s.network, 'ws')
  assert.equal(s.security, 'tls')
  assert.equal(s.path, '/ws')
  assert.equal(s.host, 'cdn.example.com')
  assert.equal(s.sni, 'cdn.example.com')
  assert.deepEqual(s.alpn, ['h2', 'http/1.1'])
  assert.equal(s.name, 'سرور اول')
  assert.equal(s.encryption, 'none')
})

test('parses a VLESS + REALITY + xtls-rprx-vision link', () => {
  const parsed = parseProxyLink(VLESS_REALITY)
  assert.ok(parsed)
  const s = parsed.server
  assert.equal(s.security, 'reality')
  assert.equal(s.flow, 'xtls-rprx-vision')
  assert.equal(s.pbk, 'SbVKOEMjK0sIlbwg4TIBgHoBac6VblXYYz1n6UZ8XgU')
  assert.equal(s.sid, '6ba85179')
  assert.equal(s.spiderX, '/')
  assert.equal(s.sni, 'www.microsoft.com')
  assert.equal(s.port, 2053)
  assert.equal(validateConfig(s), null)
})

test('persian remark survives double encoding', () => {
  const parsed = parseProxyLink(VLESS_REALITY)
  assert.ok(parsed)
  assert.equal(parsed.server.name, 'Reality-TE')
})

test('trojan links are parsed and marked supported', () => {
  const parsed = parseProxyLink('trojan://p@ssw0rd@trojan.example.com:443?sni=trojan.example.com&type=tcp#Trojan')
  assert.ok(parsed)
  assert.equal(parsed.server.protocol, 'trojan')
  assert.equal(parsed.server.credential, 'p@ssw0rd')
  assert.equal(parsed.server.security, 'tls')
  assert.equal(parsed.server.name, 'Trojan')
})

test('a query containing @ does not move the credential split', () => {
  // Some panels emit an unencoded '@' inside the ws path; the separator is the
  // last '@' *before* the query, never one inside it.
  const parsed = parseProxyLink(
    'vless://1b6e8c2a-4f3d-4a5b-9c1e-7d2f8a6b5c4d@example.server.com:443?encryption=none&security=tls&type=ws&path=/@ws&host=cdn.example.com#at-query'
  )
  assert.ok(parsed)
  assert.equal(parsed.server.address, 'example.server.com')
  assert.equal(parsed.server.port, 443)
  assert.equal(parsed.server.credential, '1b6e8c2a-4f3d-4a5b-9c1e-7d2f8a6b5c4d')
  assert.equal(parsed.server.path, '/@ws')
  assert.equal(parsed.server.supported, true)
})

/** Drop CSS comments so a doc comment cannot satisfy a "not used" assertion. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

test('theme registry: sixteen themes in two families, dark stays the default', () => {
  const { THEMES, THEME_IDS, isThemeId, themeMeta, themeKind, themeBackground } =
    require('../../src/shared/themes') as typeof import('../../src/shared/themes')

  assert.equal(THEME_IDS.length, 16, 'the app ships ten palettes and six photo themes')
  assert.equal(THEMES.length, THEME_IDS.length)
  assert.equal(new Set(THEME_IDS).size, THEME_IDS.length, 'ids are unique')
  assert.deepEqual(
    THEMES.map((theme) => theme.id),
    [...THEME_IDS],
    'the registry follows the declared order'
  )

  // The near-black look stays the shipped default and the fallback.
  assert.equal(DEFAULT_SETTINGS.theme, 'dark')
  assert.equal(THEMES[0].id, 'dark')
  assert.equal(themeMeta('dark').background, '#05060a')
  assert.equal(themeMeta('nonsense').id, 'dark', 'an unknown id falls back to dark')
  assert.equal(themeMeta(null).id, 'dark')
  assert.equal(isThemeId('noir'), true)
  assert.equal(isThemeId('solarized'), false)

  const hex = /^#[0-9a-f]{6}$/i
  for (const theme of THEMES) {
    assert.ok(theme.kind === 'dark' || theme.kind === 'light', `${theme.id}: kind`)
    assert.match(theme.background, hex, `${theme.id}: pre-paint colour`)
    for (const key of ['base', 'raised', 'text'] as const) {
      assert.match(theme.swatch[key], hex, `${theme.id}: swatch.${key}`)
    }
    // Every label is trilingual, and the English one carries no Persian.
    for (const lang of ['fa', 'en', 'tr'] as const) {
      const value = theme.label[lang]
      assert.ok(typeof value === 'string' && value.trim().length > 0, `${theme.id}: label.${lang}`)
    }
    assert.ok(!/[؀-ۿ]/.test(theme.label.en), `${theme.id}: English label must be English`)
    assert.ok(!/[؀-ۿ]/.test(theme.label.tr as string), `${theme.id}: Turkish label`)
  }

  assert.equal(THEMES.filter((theme) => theme.kind === 'dark').length, 13)
  assert.equal(THEMES.filter((theme) => theme.kind === 'light').length, 3)

  // Two families, one registry: the palettes keep their shipped order (so a
  // stored theme or a muscle-memory shortcut never shifts), and the photo
  // themes are appended after them. A photograph is a photograph of light,
  // so every photo theme is night-kind: the glass on top of it stays dark.
  const { PHOTO_THEME_IDS, COLOUR_THEME_IDS } =
    require('../../src/shared/themes') as typeof import('../../src/shared/themes')
  assert.deepEqual([...PHOTO_THEME_IDS], ['skyline', 'aurora', 'damavand', 'dune', 'caspian', 'hyrcanian'])
  assert.deepEqual(
    [...COLOUR_THEME_IDS],
    ['dark', 'midnight', 'graphite', 'noir', 'forest', 'ember', 'plum', 'light', 'paper', 'frost']
  )
  for (const id of PHOTO_THEME_IDS) {
    assert.equal(themeMeta(id).family, 'photo', `${id} is a photo theme`)
    assert.equal(themeMeta(id).kind, 'dark', `${id} keeps dark glass over its light`)
  }
  for (const id of COLOUR_THEME_IDS) {
    assert.equal(themeMeta(id).family, 'colour', `${id} is a flat palette`)
  }
  assert.equal(themeKind('paper'), 'light')
  assert.equal(themeKind('graphite'), 'dark')
  assert.equal(themeBackground('noir'), '#000000')
  assert.equal(themeBackground('frost'), '#eef3f8')
})

test('photo themes are photographs behind the glass, in their own section', () => {
  const { PHOTO_THEME_IDS } = require('../../src/shared/themes') as typeof import('../../src/shared/themes')
  const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')

  /* 1 — every photo theme ships its photograph, inside the bundle budget */
  for (const id of PHOTO_THEME_IDS) {
    const file = join(resolve(process.cwd(), 'src/renderer/src/assets/wallpapers'), `${id}.webp`)
    assert.ok(existsSync(file), `${id} ships a wallpaper`)
    assert.ok(statSync(file).size < 160_000, `${id} wallpaper stays under 160 kB`)
  }

  /* 2 — the renderer map covers exactly the photo family */
  const wallpapers = read('src/renderer/src/lib/wallpapers.ts')
  for (const id of PHOTO_THEME_IDS) {
    assert.ok(wallpapers.includes(`import ${id} from '../assets/wallpapers/${id}.webp'`), `wallpapers imports ${id}`)
  }
  assert.equal(
    (wallpapers.match(/from '\.\.\/assets\/wallpapers\//g) ?? []).length,
    PHOTO_THEME_IDS.length,
    'one import per photo theme'
  )
  assert.ok(wallpapers.includes('export function wallpaperFor'), 'with a lookup the shell can ask')

  /* 3 — the shell paints it under the aurora, and flat palettes paint nothing */
  const app = read('src/renderer/src/App.tsx')
  assert.ok(app.includes('function Wallpaper('), 'the shell owns the layer')
  assert.ok(app.includes('wallpaperFor(themeId)'), 'resolved through the registry id')
  assert.ok(app.includes('if (!url) return null'), 'a flat palette renders no layer at all')
  assert.ok(app.includes('var(--wallpaper-scrim), url('), "the theme's own scrim stacks over the photo")
  const base = read('src/renderer/src/styles/base.css')
  assert.ok(base.includes('.wallpaper {'), 'the layer has a rule of its own')
  assert.ok(/\.wallpaper \{[\s\S]*?background-size: cover/.test(base), 'and the photo fills the window')

  /* 4 — the Themes page splits the picker: palettes, photos, public */
  const themesPage = read('src/renderer/src/pages/Themes.tsx')
  assert.ok(themesPage.includes("theme.family === 'colour'"), 'the palette half filters on family')
  assert.ok(themesPage.includes("theme.family === 'photo'"), 'and so does the photo half')
  assert.ok(themesPage.includes('theme-picker theme-picker--photo'), 'the photo cards get their own grid')
  assert.ok(themesPage.includes('wallpaperFor(theme.id)'), 'a photo card shows the photo itself')
  assert.ok(themesPage.includes("t('themePhotoField')"), 'under its own trilingual heading')
  assert.ok((themesPage.match(/role="radiogroup"/g) ?? []).length >= 3, 'three groups, all announced')
  // the families are categories you pick up top, not one long scroll
  assert.ok(themesPage.includes('role="tablist"'), 'the page opens with a category switcher')
  assert.ok(themesPage.includes('themes-tabs__btn'), 'one button per family')
  const sheet = read('src/renderer/src/styles/components.css')
  assert.ok(sheet.includes('.themes-tabs {') && sheet.includes('grid-template-columns: repeat(3, 1fr)'), 'the switcher is a full row, never a scroll strip')
  // and an empty catalogue says simply that there are no themes yet
  const strings = read('src/renderer/src/lib/i18n.tsx')
  assert.ok(strings.includes("themePublicEmpty: { fa: 'هنوز تمی نیست.'"), 'the empty state stays plain')
  // Settings keeps a door to the page, not the picker itself.
  const settingsNow = read('src/renderer/src/pages/Settings.tsx')
  assert.ok(!settingsNow.includes('theme-picker'), 'the picker left Settings entirely')
  assert.ok(settingsNow.includes('naxlo:goto-themes'), 'Settings hands over through an event')

  /* 5 — every photo theme has a CSS block of its own, plus a scrim */
  const themesCss = read('src/renderer/src/styles/themes.css')
  for (const id of PHOTO_THEME_IDS) {
    assert.ok(themesCss.includes(`[data-theme='${id}']`), `themes.css paints ${id}`)
  }
  assert.equal(
    (themesCss.match(/--wallpaper-scrim:/g) ?? []).length,
    PHOTO_THEME_IDS.length,
    'one scrim per photo theme'
  )

  /* 6 — the pipelines mirror the family, and the previews are the photo */
  const wall = read('scripts/make-wallpapers.mjs')
  const ids = [...wall.matchAll(/^\s{2}'([a-z]+)',?$/gm)].map((match) => match[1])
  assert.deepEqual(ids, [...PHOTO_THEME_IDS], 'make-wallpapers lists the photo family once')
  const art = read('scripts/make-theme-art.mjs')
  assert.ok(art.includes('const PHOTO_IDS ='), 'make-theme-art knows which masters are photos')
  for (const id of PHOTO_THEME_IDS) {
    assert.ok(art.includes(`'${id}'`), `make-theme-art cuts ${id}`)
  }
})

test('the themes page owns the picker, and public themes come from the host', () => {
  const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')

  /* 1 — the page is a first-class citizen: rail, route, shortcut, palette */
  const sidebar = read('src/renderer/src/components/Sidebar.tsx')
  assert.ok(sidebar.includes("{ id: 'themes', label: 'navThemes', icon: 'palette' }"), 'the rail carries it')
  const app = read('src/renderer/src/App.tsx')
  assert.ok(app.includes("{page === 'themes' ? <Themes /> : null}"), 'the shell routes it')
  assert.ok(app.includes("else if (key === '9') setPage('themes')"), 'Ctrl+9 reaches it')
  assert.ok(app.includes("'naxlo:goto-themes'"), 'and Settings can send you there')

  /* 2 — the public catalogue: remote input, validated like remote input */
  const pub = read('src/renderer/src/lib/publicThemes.ts')
  assert.ok(pub.includes("PUBLIC_THEMES_URL = 'https://vpn.naxlo.ir/file/theme/index.json'"), 'the catalogue url')
  assert.equal(
    pub.includes('PUBLIC_THEME_BUDGET_BYTES = 5_000_000'),
    true,
    'the five-megabyte budget is code, not a promise'
  )
  const {
    parseCatalogue,
    publicThemeVars,
    PUBLIC_WALLPAPER_MAX_BYTES
  } = require('../../src/renderer/src/lib/publicThemes') as typeof import('../../src/renderer/src/lib/publicThemes')
  assert.ok(PUBLIC_WALLPAPER_MAX_BYTES <= 800_000, 'one public wallpaper has a ceiling')
  const good = {
    id: 'Dune',
    name: { fa: 'کویر', en: 'Dune' },
    wallpaper: 'dune.webp',
    preview: 'dune-preview.webp',
    background: '#120c07',
    text: '#f7ecdf',
    tint: '251, 191, 36',
    scrim: '10, 6, 3'
  }
  const parsed = parseCatalogue({ version: 1, themes: [
    good,
    { ...good, id: 'no-english', name: { fa: 'فقط فارسی' } },
    { ...good, id: 'path', wallpaper: '../escape.webp' },
    { ...good, id: 'hex', background: 'orange' },
    { ...good, id: 'triple', tint: '251,191' },
    { ...good, id: 'dune' }
  ] })
  assert.deepEqual(parsed.map((theme) => theme.id), ['dune'], 'junk entries drop, the good one survives lowercased')
  assert.equal(parseCatalogue(null).length, 0, 'a broken catalogue is an empty catalogue, not a crash')
  const vars = publicThemeVars(parsed[0])
  assert.equal(vars['--bg'], '#120c07', 'the entry colour becomes the surface colour')
  assert.equal(vars['color-scheme'], 'dark', 'a public theme is always dark glass')
  assert.ok(vars['--wallpaper-scrim'].includes('rgba(10, 6, 3,'), 'and its scrim stacks over the photo')

  /* 3 — the webview may actually fetch and paint those pixels */
  const csp = read('src/renderer/index.html')
  const img = csp.slice(csp.indexOf('img-src'), csp.indexOf(';', csp.indexOf('img-src')))
  const connect = csp.slice(csp.indexOf('connect-src'), csp.indexOf(';', csp.indexOf('connect-src')))
  assert.ok(img.includes('https://vpn.naxlo.ir'), 'img-src allows the catalogue host')
  assert.ok(connect.includes('https://vpn.naxlo.ir'), 'connect-src allows the fetch')

  /* 4 — the user's budget: what the theme system puts in the bundle stays
        under 5 MB. The published catalogue lives on the project's host now
        (the website left this repository), and the panel enforces the same
        ceiling there; list.php reports the running total. */
  let bytes = 0
  for (const dir of ['src/renderer/src/assets/themes', 'src/renderer/src/assets/wallpapers']) {
    for (const file of readdirSync(resolve(process.cwd(), dir))) {
      bytes += statSync(join(resolve(process.cwd(), dir), file)).size
    }
  }
  assert.ok(bytes < 5_000_000, `bundled theme assets stay under five megabytes, saw ${(bytes / 1048576).toFixed(2)} MB`)

  /* 5 — every new string ships in all three languages */  /* 7 — every new string ships in all three languages */
  const fa = read('src/renderer/src/lib/i18n.tsx')
  const tr = read('src/renderer/src/lib/i18n-tr.ts')
  for (const key of ['navThemes', 'themesIntro', 'themeSectionColour', 'themeSectionPublic', 'themePublicHint', 'themePublicLoading', 'themePublicEmpty', 'themePublicClear', 'themeSettingsMoved', 'themeOpenPage']) {
    assert.ok(fa.includes(`${key}: {`), `fa/en carries ${key}`)
    assert.ok(tr.includes(`${key}:`), `tr carries ${key}`)
  }
})

test('themed app icons ship for every palette', () => {
  const { THEME_IDS } = require('../../src/shared/themes') as typeof import('../../src/shared/themes')
  const iconsDir = resolve(process.cwd(), 'build/themes')

  for (const id of THEME_IDS) {
    for (const suffix of ['.png', '-tray.png', '-tray@2x.png']) {
      assert.ok(existsSync(join(iconsDir, id + suffix)), `${id}${suffix} is rendered`)
    }
  }

  // The pipeline's palette list must track the registry, and the `dark` set has
  // to reproduce the shipped brand colours exactly.
  const script = readFileSync(resolve(process.cwd(), 'scripts/make-theme-icons.mjs'), 'utf8')
  for (const id of THEME_IDS) {
    assert.ok(new RegExp(`\\n  ${id}: \\{`).test(script), `make-theme-icons defines ${id}`)
  }
  const appSvg = readFileSync(resolve(process.cwd(), 'build/icon-source.svg'), 'utf8')
  const traySvg = readFileSync(resolve(process.cwd(), 'build/tray-source.svg'), 'utf8')
  const dark = script.slice(script.indexOf('  dark: {'), script.indexOf('  midnight: {'))
  for (const colour of dark.match(/'#[0-9a-f]{6}'/g) ?? []) {
    const hex = colour.slice(1, -1)
    assert.ok(
      appSvg.includes(hex) || traySvg.includes(hex),
      `the dark palette reuses a shipped brand colour: ${hex}`
    )
  }

  // Both desktop editions repaint at startup and on a theme change.
  const electron = readFileSync(resolve(process.cwd(), 'src/main/lib/themeChrome.ts'), 'utf8')
  assert.ok(electron.includes('process.resourcesPath'), 'packaged path')
  assert.ok(electron.includes("join(app.getAppPath(), 'build', 'themes')"), 'dev path')
  const index = readFileSync(resolve(process.cwd(), 'src/main/index.ts'), 'utf8')
  assert.ok(index.includes('applyThemeWindowIcon(mainWindow)'), 'Electron applies at startup')
  assert.ok(index.includes('refreshTrayIcon()'), 'and repaints the tray')
  const ipc = readFileSync(resolve(process.cwd(), 'src/main/ipc.ts'), 'utf8')
  assert.ok(ipc.includes('next.theme !== previous.theme'), 'Electron applies on change')
  const tray = readFileSync(resolve(process.cwd(), 'src/main/tray.ts'), 'utf8')
  assert.ok(tray.includes('themeTrayIconPath()'), 'the tray picks the themed image')

  const builder = readFileSync(resolve(process.cwd(), 'electron-builder.yml'), 'utf8')
  assert.ok(builder.includes('- from: build/themes'), 'the icons ship in extraResources')

  const tauriConf = readFileSync(resolve(process.cwd(), 'tauri/tauri.conf.json'), 'utf8')
  assert.ok(tauriConf.includes('"../build/themes"'), 'the Rust edition bundles them')
  const rustChrome = readFileSync(resolve(process.cwd(), 'tauri/src/chrome.rs'), 'utf8')
  assert.ok(rustChrome.includes('pub fn apply'), 'Rust applies them')
  const rustLib = readFileSync(resolve(process.cwd(), 'tauri/src/lib.rs'), 'utf8')
  assert.ok(rustLib.includes('mod chrome;') && rustLib.includes('chrome::apply('), 'at startup')
  const rustCommands = readFileSync(resolve(process.cwd(), 'tauri/src/commands.rs'), 'utf8')
  assert.ok(rustCommands.includes('crate::chrome::apply(&app'), 'and on a theme change')
})

test('every theme ships picker artwork', () => {
  const { THEME_IDS } = require('../../src/shared/themes') as typeof import('../../src/shared/themes')
  const artDir = resolve(process.cwd(), 'src/renderer/src/assets/themes')
  const masterDir = resolve(process.cwd(), 'build/themes/art')
  const tileDir = resolve(process.cwd(), 'android/app/src/main/res/drawable-nodpi')

  for (const id of THEME_IDS) {
    const preview = join(artDir, `${id}.webp`)
    const master = join(masterDir, `${id}.webp`)
    const tile = join(tileDir, `theme_art_${id}.webp`)
    assert.ok(existsSync(preview), `${id} has a picker preview`)
    assert.ok(existsSync(master), `${id} has a committed master`)
    assert.ok(existsSync(tile), `${id} has an Android picker tile`)
    assert.ok(statSync(preview).size < 40_000, `${id} preview stays small`)
    assert.ok(statSync(tile).size < 12_000, `${id} tile stays small`)
  }

  // The renderer map covers exactly the registry, no more and no less.
  const themeArt = readFileSync(resolve(process.cwd(), 'src/renderer/src/lib/themeArt.ts'), 'utf8')
  for (const id of THEME_IDS) {
    assert.ok(themeArt.includes(`import ${id} from '../assets/themes/${id}.webp'`), `themeArt imports ${id}`)
  }
  assert.equal((themeArt.match(/from '\.\.\/assets\/themes\//g) ?? []).length, THEME_IDS.length, 'one import per theme')

  // The picker lives on the Themes page now, and the sheet lays it out.
  const themesPage = readFileSync(resolve(process.cwd(), 'src/renderer/src/pages/Themes.tsx'), 'utf8')
  assert.ok(themesPage.includes('THEME_ART[theme.id]'), 'the picker shows the art')
  const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/components.css'), 'utf8')
  assert.ok(css.includes('.theme-card__art'), 'the preview has an art layer')
  assert.match(css, /\.theme-card__art \{[\s\S]*?object-fit: cover/)

  // The Compose picker paints it, once per theme.
  const screens = readFileSync(resolve(process.cwd(), 'android/app/src/main/java/net/naxlo/android/ui/Screens.kt'), 'utf8')
  for (const id of THEME_IDS) {
    assert.ok(screens.includes(`R.drawable.theme_art_${id}`), `Screens.kt paints ${id}`)
  }
  assert.ok(screens.includes('painterResource(choice.art)'), 'the picker uses the art')

  // The pipeline script must not drift from the registry.
  const script = readFileSync(resolve(process.cwd(), 'scripts/make-theme-art.mjs'), 'utf8')
  const ids = [...script.matchAll(/^\s{2}'([a-z]+)',?$/gm)].map((match) => match[1])
  assert.deepEqual(ids, [...THEME_IDS], 'make-theme-art lists every theme once')
})

test('the left-to-right layout is one scoped layer', () => {
  const read = (name: string): string =>
    readFileSync(resolve(process.cwd(), 'src/renderer/src/styles', name), 'utf8')

  // Import order: the direction layer sits with the layout sheets and before
  // the palettes, so `themes.css` still has the last word on colour.
  const order = read('global.css')
    .split('\n')
    .filter((line) => line.startsWith('@import'))
    .map((line) => line.match(/@import\s+'\.\/([^']+)'/)?.[1] ?? line)
  assert.deepEqual(
    order,
    ['tokens.css', 'base.css', 'flags.css', 'components.css', 'animations.css', 'ltr.css', 'theme-light.css', 'themes.css'],
    'global.css imports the layers in order'
  )

  const ltr = read('ltr.css')
  const components = read('components.css')
  const tokens = read('tokens.css')

  // Every rule in the layer is scoped to LTR, so Persian cannot regress.
  const selectors = [...stripComments(ltr).matchAll(/([^{}@]+)\{/g)]
    .map((match) => match[1].trim())
    .filter((selector) => selector.length > 0)
    .flatMap((group) => group.split(',').map((part) => part.trim()))
  assert.ok(selectors.length > 40, `the layer is substantial (${selectors.length} selectors)`)
  for (const selector of selectors) {
    assert.ok(
      selector.startsWith("html[dir='ltr']"),
      `ltr.css rule is scoped to the LTR root: ${selector}`
    )
  }

  // The ad-hoc patches it replaces are gone from the component sheet.
  assert.ok(!components.includes("html[dir='ltr']"), 'components.css keeps no LTR one-offs')
  assert.match(ltr, /html\[dir='ltr'\] \.modal__actions \{[\s\S]*?flex-direction: row-reverse/)

  // Latin typography: a platform face, not the Persian one.
  assert.match(ltr, /html\[dir='ltr'\] \{[\s\S]*?--font:[^;]*system-ui/)
  assert.ok(!/--font:[^;]*Vazirmatn/.test(ltr.slice(ltr.indexOf('--font:'), ltr.indexOf(';', ltr.indexOf('--font:')))), 'no Vazirmatn in the LTR stack')
  assert.match(ltr, /font-variant-numeric: tabular-nums/)
  assert.match(ltr, /white-space: nowrap/)
  assert.match(ltr, /text-overflow: ellipsis/)

  // Direction-sensitive motion is token-driven, in both directions.
  for (const token of ['--travel-forward', '--nudge-forward', '--shine-from', '--shine-to']) {
    assert.ok(tokens.includes(token + ':'), `tokens.css defines ${token}`)
  }
  const rtlBlock = tokens.slice(tokens.indexOf("[dir='rtl'] {"))
  for (const token of ['--travel-forward', '--nudge-forward']) {
    assert.ok(rtlBlock.includes(token + ': -'), `${token} flips sign in RTL`)
  }
  assert.match(components, /\.switch--on \.switch__knob \{[\s\S]*?translateX\(var\(--travel-forward\)\)/)
  assert.match(components, /\.about-link:hover \{[\s\S]*?translateX\(var\(--nudge-forward\)\)/)
  assert.match(components, /\[dir='rtl'\] \.btn:hover \.btn__shine \{[\s\S]*?animation-name: shine-rtl/)
  assert.ok(read('animations.css').includes('@keyframes shine-rtl'), 'the mirrored sweep exists')

  // The select chevron sits at the inline end in both directions.
  assert.match(components, /background-position: right 12px center/)
  assert.match(components, /\[dir='rtl'\] \.select \{[\s\S]*?background-position: left 12px center/)

  /* The responsive blocks at the end of components.css own the narrow-window
     layout. A scoped `html[dir='ltr'] .x` rule out-specifies them, so the two
     must never touch the same property of the same selector. */
  const mediaPairs = new Set<string>()
  for (const block of components.matchAll(/@media[^{]*\{([\s\S]*?)\n\}/g)) {
    for (const rule of block[1].matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const selector of rule[1].split(',').map((part) => part.trim())) {
        for (const declaration of rule[2].split(';')) {
          const property = declaration.split(':')[0]?.trim()
          if (property) mediaPairs.add(`${selector}|${property}`)
        }
      }
    }
  }
  assert.ok(mediaPairs.size > 20, `the responsive blocks were parsed (${mediaPairs.size} declarations)`)
  for (const rule of stripComments(ltr).matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    for (const selector of rule[1].split(',').map((part) => part.trim().replace(/^html\[dir='ltr'\]\s*/, ''))) {
      for (const declaration of rule[2].split(';')) {
        const property = declaration.split(':')[0]?.trim()
        if (!property) continue
        assert.ok(
          !mediaPairs.has(`${selector}|${property}`),
          `ltr.css must not override the responsive layout: ${selector} { ${property} }`
        )
      }
    }
  }
})

test('renderer CSS runs on the webviews the Rust edition ships in', () => {
  const stylesDir = resolve(process.cwd(), 'src/renderer/src/styles')
  const sheets = readdirSync(stylesDir)
    .filter((name) => name.endsWith('.css'))
    .map((name) => ({ name, css: readFileSync(join(stylesDir, name), 'utf8') }))
  assert.ok(sheets.length >= 7, 'the style sheets are all there')

  for (const { name, css } of sheets) {
    // WebKitGTK 2.38 and WKWebView up to Safari 16.1 drop a declaration whose
    // value they cannot parse, so colour mixing silently removed borders and
    // panel fills in the Rust/Tauri edition.
    assert.ok(!/color-mix\s*\(/.test(stripComments(css)), `${name}: no colour mixing`)

    // WebKit still needs the prefix for backdrop blur.
    const lines = css.split('\n')
    lines.forEach((line, index) => {
      if (!/^\s*backdrop-filter:/.test(line)) return
      const value = line.split(':').slice(1).join(':').trim()
      const sibling = lines.slice(index + 1, index + 3).join(' ')
      assert.ok(
        sibling.includes('-webkit-backdrop-filter: ' + value),
        `${name}:${index + 1}: backdrop-filter needs its -webkit- sibling`
      )
    })
  }

  /* Two more ways a declaration can vanish silently on those engines:
     a `var()` that nobody defines, and an unprefixed `mask-image`. */
  const defined = new Set<string>()
  for (const { css } of sheets) {
    for (const match of stripComments(css).matchAll(/(--[a-z0-9-]+)\s*:/g)) defined.add(match[1])
  }
  // The Tauri pre-paint script defines its own tokens from JavaScript.
  const tauriDoc = readFileSync(resolve(process.cwd(), 'tauri/ui/index.html'), 'utf8')
  for (const match of tauriDoc.matchAll(/setProperty\(\s*'(--[a-z0-9-]+)'/g)) defined.add(match[1])

  for (const { name, css } of sheets) {
    for (const match of stripComments(css).matchAll(/var\(\s*(--[a-z0-9-]+)\s*([,)])/g)) {
      assert.ok(
        defined.has(match[1]) || match[2] === ',',
        `${name}: var(${match[1]}) is neither defined nor given a fallback`
      )
    }

    const lines = css.split('\n')
    lines.forEach((line, index) => {
      if (!/^\s*mask-image:/.test(line)) return
      const value = line.split(':').slice(1).join(':').trim()
      const sibling = lines.slice(index + 1, index + 3).join(' ')
      assert.ok(
        sibling.includes('-webkit-mask-image: ' + value),
        `${name}:${index + 1}: mask-image needs its -webkit- sibling`
      )
    })
  }

  const tokens = sheets.find((sheet) => sheet.name === 'tokens.css')!.css
  for (const token of [
    '--wash-a', '--wash-b', '--aurora-b', '--aurora-vignette',
    '--power-disc-hi', '--power-disc-lo', '--power-disc-inset', '--power-disc-shade',
    '--modal-hi', '--modal-lo', '--log-core',
    '--success-line', '--warning-line', '--danger-line', '--danger-fill', '--danger-fill-soft'
  ]) {
    assert.ok(tokens.includes(token + ':'), `tokens.css defines ${token}`)
  }
  for (const accent of ['cyan', 'violet', 'emerald', 'amber', 'rose']) {
    const block = tokens.slice(tokens.indexOf(`[data-accent='${accent}']`))
    const body = block.slice(0, block.indexOf('\n}'))
    for (const token of [
      '--accent-line', '--accent-line-strong', '--accent-fill', '--accent-fill-soft',
      '--accent-line-day', '--accent-line-strong-day', '--accent-fill-day', '--accent-fill-soft-day',
      '--wash-a'
    ]) {
      assert.ok(body.includes(token + ':'), `the ${accent} accent defines ${token}`)
    }
  }

  // Every registered theme has its own block, and the light family keys off
  // data-kind so `paper` and `frost` inherit the day overrides.
  const { THEME_IDS } = require('../../src/shared/themes') as typeof import('../../src/shared/themes')
  const themesCss = readFileSync(join(stylesDir, 'themes.css'), 'utf8')
  for (const id of THEME_IDS) {
    assert.ok(themesCss.includes(`[data-theme='${id}']`), `themes.css paints ${id}`)
  }
  const lightCss = readFileSync(join(stylesDir, 'theme-light.css'), 'utf8')
  assert.ok(lightCss.includes("[data-kind='light']"), 'the day overrides key off data-kind')
  assert.ok(!lightCss.includes("[data-theme='light']"), 'no stale data-theme selector')
  assert.ok(lightCss.includes('--accent-line: var(--accent-line-day)'), 'day mode remaps the tints')

  // Motion: one blanket rule for both switches, spinners exempt, hidden pauses.
  const animations = sheets.find((sheet) => sheet.name === 'animations.css')!.css
  assert.ok(/@media \(prefers-reduced-motion: reduce\)/.test(animations))
  assert.ok(animations.includes('*:not(.spinner):not(.spin-slow)'), 'the OS rule is blanket')
  assert.ok(animations.includes('html.is-hidden'), 'a hidden window pauses its animations')
  assert.ok(!animations.includes('translateY(1200%)'), 'the scan sweep is viewport-relative')
  const base = sheets.find((sheet) => sheet.name === 'base.css')!.css
  assert.ok(base.includes('.reduce-motion *:not(.spinner):not(.spin-slow)'), 'the app toggle matches')

  // The server list animates once per row, and only the first rows at all.
  const card = readFileSync(resolve(process.cwd(), 'src/renderer/src/components/ServerCard.tsx'), 'utf8')
  assert.ok(!/^\s*layout$/m.test(card), 'a server card no longer runs layout projection')
  assert.ok(card.includes('ENTRANCE_LIMIT'), 'the entrance stagger is capped')
  const servers = readFileSync(resolve(process.cwd(), 'src/renderer/src/pages/Servers.tsx'), 'utf8')
  const start = servers.indexOf('const renderCard')
  const body = servers.slice(start, servers.indexOf('\n  return (', start))
  assert.ok(start > 0 && body.length > 0, 'renderCard is still there')
  assert.ok(!body.includes('motion.div'), 'renderCard returns the card itself, not a wrapper')
  assert.ok(body.includes('index={index}'), 'the card gets its list position')
})

test('all four clients agree on the theme registry', () => {
  const { THEMES, THEME_IDS, THEME_STORAGE_KEY } =
    require('../../src/shared/themes') as typeof import('../../src/shared/themes')

  // Rust: the settings layer clamps what the webview cannot.
  const settings = readFileSync(resolve(process.cwd(), 'tauri/src/settings.rs'), 'utf8')
  const rustList = settings.slice(settings.indexOf('pub const THEME_IDS'))
  const rustIds = [...rustList.slice(0, rustList.indexOf('];')).matchAll(/"([a-z]+)"/g)].map((m) => m[1])
  assert.deepEqual(rustIds, [...THEME_IDS], 'settings.rs mirrors the registry')
  assert.ok(settings.includes('pub fn clamp_theme'), 'an unknown theme is clamped')
  assert.ok(settings.includes('sanitise(&mut settings)'), 'load and merge_patch both sanitise')

  // Tauri shell: the pre-paint script must know every palette, or a stored
  // `noir` would flash the default near-black before React boots.
  const shell = readFileSync(resolve(process.cwd(), 'tauri/ui/index.html'), 'utf8')
  assert.ok(shell.includes(`localStorage.getItem('${THEME_STORAGE_KEY}')`), 'reads the mirrored id')
  for (const theme of THEMES) {
    const entry = new RegExp(
      `${theme.id}: \\{ bg: '${theme.background}', text: '${theme.swatch.text}', kind: '${theme.kind}' \\}`
    )
    assert.ok(entry.test(shell), `index.html pre-paints ${theme.id} with the registry colours`)
  }
  assert.ok(shell.includes('--prepaint-bg'), 'the colours are custom properties, not hard-coded')

  // The renderer is what writes that key.
  const store = readFileSync(resolve(process.cwd(), 'src/renderer/src/lib/store.tsx'), 'utf8')
  assert.ok(store.includes('THEME_STORAGE_KEY'), 'the store mirrors the theme for the next launch')
  assert.ok(
    readFileSync(resolve(process.cwd(), 'src/main/window.ts'), 'utf8').includes('themeBackground'),
    'Electron pre-paints the window from the registry'
  )

  // Android: the Compose port carries the same ten palettes and names.
  const androidRoot = resolve(process.cwd(), 'android/app/src/main')
  const models = readFileSync(join(androidRoot, 'java/net/naxlo/android/core/Models.kt'), 'utf8')
  const kotlinIds = [...models.slice(models.indexOf('val THEME_IDS')).matchAll(/"([a-z]+)"/g)].map((m) => m[1])
  assert.deepEqual(kotlinIds.slice(0, THEME_IDS.length), [...THEME_IDS], 'Models.kt mirrors the registry')

  const kotlinTheme = readFileSync(join(androidRoot, 'java/net/naxlo/android/ui/Theme.kt'), 'utf8')
  for (const id of THEME_IDS) {
    assert.ok(kotlinTheme.includes(`"${id}" to Surfaces(`), `Theme.kt paints ${id}`)
  }
  assert.ok(kotlinTheme.includes('fun normaliseTheme'), 'an unknown id falls back to dark')
  assert.ok(kotlinTheme.includes('fun NaxloTheme(theme: String'), 'the theme is chosen by id')

  const screens = readFileSync(join(androidRoot, 'java/net/naxlo/android/ui/Screens.kt'), 'utf8')
  assert.ok(!screens.includes('NaxloTheme(day = day)'), 'the day flag is gone from the call site')
  assert.ok(screens.includes('THEME_CHOICES.chunked(3)'), 'the picker shows all ten')
  for (const id of THEME_IDS) {
    assert.ok(screens.includes(`ThemeChoice("${id}", R.string.theme_${id}`), `the picker labels ${id}`)
    for (const locale of ['values', 'values-en', 'values-tr']) {
      const xml = readFileSync(join(androidRoot, `res/${locale}/strings.xml`), 'utf8')
      const match = xml.match(new RegExp(`<string name="theme_${id}">([^<]*)</string>`))
      assert.ok(match && match[1].trim().length > 0, `${locale} names ${id}`)
    }
  }
  // The Turkish label must not be an English or Persian copy-paste.
  const tr = readFileSync(join(androidRoot, 'res/values-tr/strings.xml'), 'utf8')
  assert.ok(tr.includes('<string name="theme_midnight">Gece yarısı</string>'))
  assert.ok(!tr.includes('<string name="theme_hint">Ten palettes'), 'the hint is translated')
})

test('settings are normalised before anything reads them', () => {
  const {
    normaliseSettings,
    clampPort,
    portsCollide,
    PORT_MIN,
    PORT_MAX
  } = require('../../src/shared/settings') as typeof import('../../src/shared/settings')

  // Nothing in, defaults out.
  assert.deepEqual(normaliseSettings(null), DEFAULT_SETTINGS)
  assert.deepEqual(normaliseSettings({}), DEFAULT_SETTINGS)
  assert.deepEqual(normaliseSettings('nonsense'), DEFAULT_SETTINGS)
  assert.deepEqual(normaliseSettings(DEFAULT_SETTINGS), DEFAULT_SETTINGS, 'defaults are already valid')

  // Ports: out of range, fractional, strings and junk all fall back.
  assert.equal(clampPort(1080, 10808), 1080)
  assert.equal(clampPort(PORT_MAX, 10808), PORT_MAX)
  assert.equal(clampPort(PORT_MAX + 1, 10808), 10808)
  assert.equal(clampPort(PORT_MIN - 1, 10808), 10808)
  assert.equal(clampPort(0, 10808), 10808)
  assert.equal(clampPort(-5, 10808), 10808)
  assert.equal(clampPort('10809', 10808), 10809, 'a hand-edited string port still works')
  assert.equal(clampPort('80', 10808), 10808)
  assert.equal(clampPort(NaN, 10808), 10808)
  assert.equal(clampPort(null, 10808), 10808)
  assert.equal(normaliseSettings({ socksPort: 80 }).socksPort, DEFAULT_SETTINGS.socksPort)
  assert.equal(normaliseSettings({ socksPort: 2080, httpPort: 2081 }).httpPort, 2081)

  // A collision is detected, not silently repaired.
  assert.equal(portsCollide({ socksPort: 10808, httpPort: 10809 }), false)
  assert.equal(portsCollide({ socksPort: 10808, httpPort: 10808 }), true)
  assert.equal(normaliseSettings({ socksPort: 10808, httpPort: 10808 }).httpPort, 10808)

  // Enums: anything the build does not know becomes the default.
  assert.equal(normaliseSettings({ language: 'de' }).language, 'fa')
  assert.equal(normaliseSettings({ language: 'tr' }).language, 'tr')
  assert.equal(normaliseSettings({ theme: 'solarized' }).theme, 'dark')
  assert.equal(normaliseSettings({ theme: 'noir' }).theme, 'noir')
  assert.equal(normaliseSettings({ accent: 'hot-pink' }).accent, 'cyan')
  assert.equal(normaliseSettings({ accent: 'rose' }).accent, 'rose')
  assert.equal(normaliseSettings({ connectionMode: 'pigeon' }).connectionMode, 'proxy')
  assert.equal(normaliseSettings({ routeMode: 'iran-direct' }).routeMode, 'iran-direct')
  assert.equal(normaliseSettings({ logLevel: 'trace' }).logLevel, 'info')
  assert.equal(normaliseSettings({ xrayLogLevel: 'nope' }).xrayLogLevel, 'warning')

  // Numbers and text.
  assert.equal(normaliseSettings({ muxConcurrency: 0 }).muxConcurrency, DEFAULT_SETTINGS.muxConcurrency)
  assert.equal(normaliseSettings({ muxConcurrency: 64 }).muxConcurrency, DEFAULT_SETTINGS.muxConcurrency)
  assert.equal(normaliseSettings({ muxConcurrency: 16 }).muxConcurrency, 16)
  assert.equal(normaliseSettings({ autoRefreshMinutes: 99999 }).autoRefreshMinutes, 0)
  assert.equal(normaliseSettings({ autoRefreshMinutes: 30 }).autoRefreshMinutes, 30)
  assert.equal(normaliseSettings({ listenAddress: '   ' }).listenAddress, '127.0.0.1')
  assert.equal(normaliseSettings({ listenAddress: '0.0.0.0' }).listenAddress, '0.0.0.0')
  assert.equal(normaliseSettings({ corePath: '  ' }).corePath, null)
  assert.equal(normaliseSettings({ corePath: '/opt/xray' }).corePath, '/opt/xray')
  assert.equal(normaliseSettings({ testUrl: 'not a url' }).testUrl, DEFAULT_SETTINGS.testUrl)
  assert.equal(normaliseSettings({ testUrl: 'file:///etc/passwd' }).testUrl, DEFAULT_SETTINGS.testUrl)
  assert.equal(normaliseSettings({ testUrl: 'https://example.com/204' }).testUrl, 'https://example.com/204')

  // Booleans are booleans.
  assert.equal(normaliseSettings({ applySystemProxy: 'yes' }).applySystemProxy, true)
  assert.equal(normaliseSettings({ applySystemProxy: false }).applySystemProxy, false)
  assert.equal(normaliseSettings({ blockAds: 1 }).blockAds, false)

  // Unknown keys are dropped rather than carried along.
  const normalised = normaliseSettings({ socksPort: 2080, adminMode: true }) as Record<string, unknown>
  assert.equal('adminMode' in normalised, false)
  assert.deepEqual(Object.keys(normalised).sort(), Object.keys(DEFAULT_SETTINGS).sort())
})

test('a profile is a whitelisted snapshot, never a settings backdoor', () => {
  const {
    PROFILE_APPEARANCE_KEYS,
    PROFILE_LIMITS,
    PROFILE_RECONNECT_KEYS,
    PROFILE_SETTING_KEYS,
    captureProfileSettings,
    clampProfileName,
    normaliseProfileList,
    normaliseProfiles,
    profileChanges,
    profileNeedsReconnect,
    profilePatch,
    pruneServerIds,
    scopeServerIds
  } = require('../../src/shared/profiles') as typeof import('../../src/shared/profiles')

  const settings = { ...DEFAULT_SETTINGS, socksPort: 20000, theme: 'frost', language: 'tr' } as typeof DEFAULT_SETTINGS

  // Capture keeps the connection keys, and the appearance only when asked for.
  const withLooks = captureProfileSettings(settings, true)
  assert.equal(withLooks.socksPort, 20000)
  assert.equal(withLooks.theme, 'frost')
  assert.equal('language' in withLooks, false, 'the language is an app preference, not a profile one')
  assert.equal('autoUpdate' in withLooks, false)
  assert.equal('corePath' in withLooks, false)
  for (const key of PROFILE_SETTING_KEYS) assert.ok(key in withLooks, `${key} is captured`)
  assert.equal('theme' in captureProfileSettings(settings, false), false, 'appearance stays out unless asked for')

  // Every key a profile may carry is a real settings key, and every key that
  // forces a rebuild is one of them.
  for (const key of [...PROFILE_SETTING_KEYS, ...PROFILE_APPEARANCE_KEYS]) {
    assert.ok(key in DEFAULT_SETTINGS, `${key} exists in the settings`)
  }
  for (const key of PROFILE_RECONNECT_KEYS) {
    assert.ok((PROFILE_SETTING_KEYS as readonly string[]).includes(key), `${key} is a captured key`)
  }

  const profile = {
    id: 'p_test',
    name: { fa: 'کار', en: 'Work', tr: 'Work' },
    settings: withLooks,
    serverIds: ['a', 'b'],
    activeServerId: 'b',
    appearance: true,
    createdAt: 1,
    updatedAt: 1
  }

  // An identical setup changes nothing, so nothing has to be confirmed.
  assert.deepEqual(profileChanges(settings, profile), [])
  assert.equal(profileNeedsReconnect(settings, profile), false)

  // A moved port rebuilds the tunnel; a recoloured window does not.
  const moved = { ...profile, settings: { ...profile.settings, socksPort: 21000 } }
  assert.deepEqual(profileChanges(settings, moved), ['socksPort'])
  assert.equal(profileNeedsReconnect(settings, moved), true)
  const recoloured = { ...profile, settings: { ...profile.settings, theme: 'paper' } }
  assert.deepEqual(profileChanges(settings, recoloured), ['theme'])
  assert.equal(profileNeedsReconnect(settings, recoloured), false, 'appearance alone never tears a tunnel down')

  // Without the flag the stored theme is kept but never written.
  const noLooks = { ...recoloured, appearance: false }
  assert.deepEqual(profileChanges(settings, noLooks), [])
  assert.equal('theme' in profilePatch(noLooks), false)
  assert.equal(profilePatch(noLooks).socksPort, 20000, 'the connection keys still apply')

  // Servers: scoped at capture, reconciled at apply.
  assert.deepEqual(scopeServerIds('all', ['a', 'b', 'c'], ['b'], 'c'), ['a', 'b', 'c'])
  assert.deepEqual(scopeServerIds('pinned', ['a', 'b', 'c'], ['b'], 'c'), ['b'])
  assert.deepEqual(scopeServerIds('selected', ['a', 'b', 'c'], ['b'], 'c'), ['c'])
  assert.deepEqual(scopeServerIds('selected', ['a', 'b'], [], 'gone'), [], 'a deleted selection claims nothing')
  assert.deepEqual(
    pruneServerIds({ ...profile, serverIds: ['gone', 'kept'], activeServerId: 'gone' }, ['kept', 'other']),
    { serverIds: ['kept'], activeServerId: 'kept', missing: 1 },
    'the first surviving member takes over'
  )
  assert.equal(pruneServerIds(profile, []).activeServerId, null, 'an empty vault selects nothing')

  // A hand-edited file cannot smuggle keys, duplicates or an oversized list.
  const junk = normaliseProfiles([
    { ...profile, settings: { ...profile.settings, language: 'tr', corePath: '/tmp/x' } },
    { ...profile },
    { id: '   ', name: { fa: '', en: '' } },
    'nonsense',
    null
  ])
  assert.equal(junk.length, 1, 'duplicates, junk and id-less entries are dropped')
  assert.equal('language' in junk[0].settings, false, 'an app preference cannot ride along')
  assert.equal('corePath' in junk[0].settings, false, 'nor a path from a newer build')
  assert.equal(junk[0].settings.socksPort, 20000)

  const many = normaliseProfiles(
    Array.from({ length: PROFILE_LIMITS.maxProfiles + 6 }, (_, index) => ({
      ...profile,
      id: `p_${index}`,
      createdAt: 100 - index
    }))
  )
  assert.equal(many.length, PROFILE_LIMITS.maxProfiles, 'the list is capped')
  assert.ok(
    many.every((entry, index) => index === 0 || many[index - 1].createdAt <= entry.createdAt),
    'and sorted by capture time, so the tray and the shortcuts never reshuffle'
  )
  assert.equal(normaliseProfileList({ profiles: many, activeId: 'gone' }).activeId, null)
  assert.equal(normaliseProfileList({ profiles: many, activeId: 'p_3' }).activeId, 'p_3')
  assert.deepEqual(normaliseProfileList('nonsense'), { profiles: [], activeId: null })

  // Server ids are de-duplicated and capped like everything else.
  const fat = normaliseProfiles([
    { ...profile, serverIds: Array.from({ length: PROFILE_LIMITS.maxServerIds + 20 }, (_, index) => `s${index % 5}`) }
  ])
  assert.equal(fat[0].serverIds.length, 5, 'duplicates collapse')

  // Names are clamped, collapsed and never empty.
  assert.equal(clampProfileName({ fa: '  کار   خانه ', en: '' }).fa, 'کار خانه')
  assert.equal(clampProfileName({ fa: '', en: '  Work   setup ' }).en, 'Work setup')
  assert.equal(
    clampProfileName({ fa: 'x'.repeat(PROFILE_LIMITS.maxNameChars + 10), en: 'y' }).fa.length,
    PROFILE_LIMITS.maxNameChars
  )
  assert.ok(clampProfileName({ fa: '   ', en: '' }).fa.length > 0, 'a blank name still renders something')
})

test('all four clients speak the same profile protocol', () => {
  const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')
  const { IPC } = require('../../src/shared/types') as typeof import('../../src/shared/types')
  const {
    PROFILE_APPEARANCE_KEYS,
    PROFILE_RECONNECT_KEYS,
    PROFILE_SETTING_KEYS
  } = require('../../src/shared/profiles') as typeof import('../../src/shared/profiles')

  /* channels + bridges */
  const channels = ['profilesList', 'profilesCapture', 'profilesRename', 'profilesRemove', 'profilesApply', 'profilesConfirm'] as const
  for (const key of channels) {
    assert.ok(IPC[key].startsWith('naxlo:profiles:'), `${key} is a naxlo:profiles channel`)
    if (key === 'profilesConfirm') continue
    assert.ok(read('src/main/ipc.ts').includes(`IPC.${key}`), `the Electron main process handles ${key}`)
  }
  const preload = read('src/preload/index.ts')
  const shim = read('tauri/ui/shim.ts')
  for (const key of channels) {
    assert.ok(preload.includes(`IPC.${key}`), `the preload bridge exposes ${key}`)
  }
  const commands = ['profiles_list', 'profiles_capture', 'profiles_rename', 'profiles_remove', 'profiles_apply']
  const rust = read('tauri/src/commands.rs')
  for (const command of commands) {
    assert.ok(shim.includes(`'${command}'`), `the Tauri shim calls ${command}`)
    assert.ok(rust.includes(`pub async fn ${command}(`), `Rust implements ${command}`)
    assert.ok(read('tauri/src/lib.rs').includes(`commands::${command},`), `${command} is registered`)
  }

  // The tray has no UI of its own, so both editions hand the confirm to the window.
  assert.ok(rust.includes('naxlo-profile-confirm'), 'Rust emits the confirmation event')
  assert.ok(shim.includes("'naxlo-profile-confirm'"), 'the shim listens for it')
  assert.ok(read('src/main/ipc.ts').includes('IPC.profilesConfirm'), 'and so does the Electron bridge')
  assert.ok(read('src/main/tray.ts').includes('setProfileSelectHandler'), 'the tray reuses the ipc code path')
  assert.ok(read('tauri/src/tray.rs').includes('SubmenuBuilder'), 'the Rust tray lists the profiles too')

  /* the Rust mirror keeps the same key lists */
  const rustProfiles = read('tauri/src/profiles.rs')
  const keyList = (name: string): string[] => {
    const from = rustProfiles.indexOf(`pub const ${name}:`)
    assert.ok(from > -1, `tauri/src/profiles.rs defines ${name}`)
    const body = rustProfiles.slice(from, rustProfiles.indexOf('];', from))
    return [...body.matchAll(/"([a-zA-Z]+)"/g)].map((match) => match[1])
  }
  assert.deepEqual(keyList('SETTING_KEYS'), [...PROFILE_SETTING_KEYS], 'Rust captures the same settings keys')
  assert.deepEqual(keyList('APPEARANCE_KEYS'), [...PROFILE_APPEARANCE_KEYS], 'and the same appearance keys')
  assert.deepEqual(keyList('RECONNECT_KEYS'), [...PROFILE_RECONNECT_KEYS], 'and rebuilds on the same changes')
  assert.ok(rustProfiles.includes('#[cfg(test)]'), 'the mirror carries its own tests')

  /* applying always goes through the validated settings path */
  const ipc = read('src/main/ipc.ts')
  assert.ok(ipc.includes('applySettingsPatch(profilePatch(profile))'), 'Electron patches through the settings apply')
  assert.ok(rust.includes('settings_set(app.clone(), crate::profiles::patch_of(&profile))'), 'Rust patches through settings_set')
  assert.ok(ipc.includes('needsConfirm: true'), 'and neither applies a rebuild silently')
  assert.ok(rust.includes('needs_confirm: true'), 'Rust asks too')

  /* the UI surfaces the user chose: card, switcher, tray, shortcut */
  const settingsPage = read('src/renderer/src/pages/Settings.tsx')
  assert.ok(settingsPage.includes("t('profilesSection')"), 'Settings has the card')
  assert.ok(settingsPage.includes('captureProfile({'), 'with a capture dialog')
  assert.ok(settingsPage.includes('renameProfile(') && settingsPage.includes('removeProfile('), 'rename and delete')
  assert.ok(read('src/renderer/src/pages/Home.tsx').includes('profile-switch'), 'Home has the quick switcher')
  const app = read('src/renderer/src/App.tsx')
  assert.ok(app.includes('event.shiftKey') && app.includes('savedProfiles[index - 1]'), 'Ctrl+Shift+1..9 applies by list order')
  assert.ok(app.includes("t('profileConfirmTitle')") && app.includes('PROFILE_CHANGE_LABEL'), 'one confirm modal, naming what changes')
  assert.ok(read('src/renderer/src/pages/Servers.tsx').includes("case 'profile':"), 'the server list can narrow to the profile servers')
  assert.ok(read('src/renderer/src/lib/store.tsx').includes('window.naxlo.profiles.list()'), 'the store loads the list at boot')

  /* trilingual, like every other string in the app */
  const messages = read('src/renderer/src/lib/i18n.tsx')
  const tr = read('src/renderer/src/lib/i18n-tr.ts')
  for (const key of [
    'profilesSection',
    'profileCapture',
    'profileApply',
    'profileConfirmTitle',
    'profileConfirmApply',
    'profileScopePinned',
    'filterProfile'
  ]) {
    assert.ok(messages.includes(`${key}:`), `${key} exists`)
    assert.ok(tr.includes(`${key}:`), `${key} has a Turkish string`)
  }

  /* the styles stay direction-agnostic, so ltr.css has nothing to override */
  const css = read('src/renderer/src/styles/components.css')
  const from = css.indexOf('.profile-card {')
  assert.ok(from > -1, 'the profile styles exist')
  const block = css.slice(from, css.indexOf('.serverlist {', from))
  assert.ok(
    !/(margin-left|margin-right|padding-left|padding-right|border-left|border-right|text-align:\s*(left|right))/.test(block),
    'profile styles use logical properties only'
  )
})

test('the palette finds a command in any of the three languages', () => {
  const {
    PALETTE_LIMIT,
    RECENT_LIMIT,
    RECENT_STORAGE_KEY,
    bestScore,
    fillTemplate,
    pushRecent,
    rankItems,
    readRecents,
    scoreQuery
  } = require('../../src/renderer/src/lib/palette') as typeof import('../../src/renderer/src/lib/palette')

  assert.equal(RECENT_STORAGE_KEY, 'naxlo-palette-recent')
  assert.ok(PALETTE_LIMIT > RECENT_LIMIT, 'a screen of results, not a scroll of them')

  // An empty query matches everything at the floor score; the order decides.
  assert.equal(scoreQuery('', 'anything'), 1)
  assert.equal(scoreQuery('   ', 'anything'), 1, 'whitespace is an empty query')
  assert.equal(scoreQuery('x', ''), 0)

  // The ladder: exact beats prefix beats word start beats substring beats
  // letters-in-order, and a miss is zero.
  const exact = scoreQuery('servers', 'Servers')
  const prefix = scoreQuery('serv', 'Servers')
  const wordStart = scoreQuery('prof', 'Apply profile: Work')
  const contains = scoreQuery('vers', 'Servers')
  const loose = scoreQuery('srv', 'Servers')
  assert.ok(exact > prefix, 'an exact hit wins')
  assert.ok(prefix > wordStart, 'a prefix wins over a word start')
  assert.ok(wordStart > contains, 'a word start wins over a substring')
  assert.ok(contains > loose, 'a substring wins over scattered letters')
  assert.ok(loose > 0, 'scattered letters still match')
  assert.equal(scoreQuery('database', 'Servers'), 0, 'and a miss is a miss')

  // Case and the Persian variants are folded before comparing, and a ZWNJ
  // becomes a word boundary — «پروفایل» has to find «پروفایل‌های اتصال».
  assert.equal(scoreQuery('SETTINGS', 'Settings'), exact)
  assert.ok(scoreQuery('پروفایل', 'پروفایل‌های اتصال') >= wordStart, 'a ZWNJ does not hide a word')
  assert.equal(scoreQuery('تنظیمات', 'تنظیمات'), exact)

  // Every spelling is offered, so an English query finds a Persian label.
  const spellings = ['تنظیمات', 'Settings', 'Ayarlar']
  assert.equal(bestScore('ayar', spellings), scoreQuery('ayar', 'Ayarlar'))
  assert.equal(bestScore('settings', spellings), scoreQuery('settings', 'Settings'))
  assert.equal(bestScore('تنظیمات', spellings), exact)
  assert.equal(bestScore('nothing', spellings), 0)

  interface Item {
    id: string
    words: string[]
  }
  const items: Item[] = [
    { id: 'page:home', words: ['اتصال', 'Connect', 'Bağlan'] },
    { id: 'page:servers', words: ['سرورها', 'Servers', 'Sunucular'] },
    { id: 'theme:midnight', words: ['پوسته: نیمه‌شب', 'Theme: Midnight', 'Tema: Gece Yarısı'] },
    { id: 'profile:work', words: ['اعمال پروفایل: کار', 'Apply profile: Work', 'Profili uygula: İş'] }
  ]
  const words = (item: Item): string[] => item.words

  // Typed: the best score leads, whatever the order in the registry.
  assert.deepEqual(
    rankItems(items, 'servers', words).map((item) => item.id),
    ['page:servers']
  )
  assert.deepEqual(
    rankItems(items, 'profile', words).map((item) => item.id),
    ['profile:work'],
    'a Persian UI answers an English query'
  )
  assert.deepEqual(
    rankItems(items, 'tema', words).map((item) => item.id),
    ['theme:midnight'],
    'and a Turkish one'
  )
  assert.deepEqual(rankItems(items, 'zzz', words), [], 'no match, no results')

  // Untyped: recents lead, then the registry's own order — and only up to the limit.
  const untyped = rankItems(items, '', words, ['theme:midnight'])
  assert.equal(untyped[0].id, 'theme:midnight', 'the last used command is first')
  assert.equal(untyped[1].id, 'page:home', 'the rest keeps its order')
  assert.equal(rankItems(items, '', words, [], 2).length, 2, 'the list is capped')
  assert.deepEqual(
    rankItems(items, '', words, ['gone', 'theme:midnight']).map((item) => item.id)[0],
    'theme:midnight',
    'a recent id that is no longer in the registry is skipped'
  )

  // Recency beats the registry order but never beats a better match.
  const tie: Item[] = [
    { id: 'one', words: ['Solar'] },
    { id: 'two', words: ['Sonar'] }
  ]
  assert.equal(rankItems(tie, 'so', words, ['two'])[0].id, 'two', 'equal scores fall back to the recently used')
  assert.equal(rankItems(tie, 'so', words, [])[0].id, 'one', 'and without recents, to the registry order')
  assert.equal(rankItems(tie, 'solar', words, ['two'])[0].id, 'one', 'a better match wins over a recent')

  // Stored recents are untrusted input: junk, duplicates, stale ids and an
  // oversized list all have to come back clean.
  assert.deepEqual(readRecents(null), [])
  assert.deepEqual(readRecents(''), [])
  assert.deepEqual(readRecents('not json'), [])
  assert.deepEqual(readRecents('{"a":1}'), [])
  assert.deepEqual(readRecents('[1,null,"a",2]'), ['a'])
  assert.deepEqual(readRecents('["a","a","b"]'), ['a', 'b'], 'duplicates collapse')
  assert.deepEqual(readRecents('["gone","a"]', ['a', 'b']), ['a'], 'unknown ids are dropped')
  assert.deepEqual(readRecents('["a","b"]', []), ['a', 'b'], 'an empty registry keeps them all')
  const many = JSON.stringify(Array.from({ length: RECENT_LIMIT + 4 }, (_, index) => `id${index}`))
  assert.equal(readRecents(many).length, RECENT_LIMIT, 'and the list is capped')

  assert.deepEqual(pushRecent(['a', 'b'], 'c'), ['c', 'a', 'b'])
  assert.deepEqual(pushRecent(['a', 'b'], 'b'), ['b', 'a'], 'a repeat moves to the front')
  assert.equal(pushRecent(Array.from({ length: RECENT_LIMIT }, (_, index) => `id${index}`), 'new').length, RECENT_LIMIT)

  assert.equal(fillTemplate('Theme: {name}', { name: 'Midnight' }), 'Theme: {name}'.replace('{name}', 'Midnight'))
  assert.equal(fillTemplate('{a} and {a}', { a: 'x' }), 'x and x', 'a placeholder may repeat')
  assert.equal(fillTemplate('{a} {b}', { a: 'x' }), 'x {b}', 'an unknown placeholder is left alone')
})

test('the palette never reaches a destructive action', () => {
  const source = stripComments(readFileSync(resolve(process.cwd(), 'src/renderer/src/components/CommandPalette.tsx'), 'utf8'))

  // It runs on a keystroke, so a typo must not be able to delete anything:
  // wiping the vault, clearing stats/logs/servers and removing a subscription
  // all stay behind their own confirmations, on the pages that own them.
  for (const forbidden of [
    'vault.wipe',
    'stats.clear',
    'logs.clear',
    'servers.clear',
    'servers.remove',
    'subscription.clear',
    'subscription.remove',
    'profiles.remove'
  ]) {
    assert.ok(!source.includes(forbidden), `the palette does not call ${forbidden}`)
  }

  // It reaches the app through the same bridge and store as the pages do.
  assert.ok(source.includes('window.naxlo.connection.connect()'), 'connecting goes through the bridge')
  assert.ok(source.includes('saveSettings('), 'appearance and language go through the store')
  assert.ok(source.includes('applyProfile('), 'and so do profiles')

  // Nothing is re-implemented: a page owns its own progress UI and the palette
  // only asks it to run.
  assert.ok(source.includes('EVENT_TEST_ALL_SERVERS'), 'the group latency test is handed to the Servers page')
  assert.ok(source.includes('EVENT_OPEN_PROFILE_CAPTURE'), 'the capture dialog is handed to Settings')
  assert.ok(source.includes('EVENT_CHECK_UPDATE'), 'the update check is handed to About')
  assert.ok(source.includes('requestPageAction(name)'), 'and it parks the request, because the page is not mounted yet')

  /* wiring + a11y */
  const app = readFileSync(resolve(process.cwd(), 'src/renderer/src/App.tsx'), 'utf8')
  assert.ok(app.includes('<CommandPalette'), 'the shell renders the palette')
  assert.ok(app.includes("key === '8'") && app.includes("setPage('tools')"), 'tools finally has a page shortcut too')
  const sidebar = readFileSync(resolve(process.cwd(), 'src/renderer/src/components/Sidebar.tsx'), 'utf8')
  assert.ok(sidebar.includes('palette-launch'), 'the rail advertises the shortcut, so it can be found')
  assert.ok(sidebar.includes('onOpenPalette'), 'and the shell owns whether it is open')

  assert.ok(source.includes("event.key.toLowerCase() === 'k'"), 'Ctrl+K opens it')
  assert.ok(source.includes('aria-modal="true"') && source.includes('role="dialog"'), 'it is a modal dialog')
  assert.ok(source.includes('role="combobox"') && source.includes('aria-activedescendant'), 'the field drives the list')
  assert.ok(source.includes('role="listbox"') && source.includes('role="option"'), 'the list is a listbox')
  assert.ok(source.includes("event.key === 'Tab'"), 'Tab cannot leave the dialog')
  assert.equal(
    source.match(/onKeyDown=\{onKeyDown\}/g)?.length,
    1,
    'one key handler: the field bubbles to the dialog, so two would run every action twice'
  )
  assert.ok(source.includes('restoreFocus.current'), 'focus goes back to where it was')
  assert.ok(source.includes('reduceMotion') || source.includes('reduce ?'), 'motion follows the reduced-motion setting')

  /* the registry is trilingual and searchable in every language */
  assert.ok(source.includes('spellings('), 'each command carries all of its spellings')
  assert.ok(source.includes('TR[key]'), 'including the Turkish overlay')
  const messages = readFileSync(resolve(process.cwd(), 'src/renderer/src/lib/i18n.tsx'), 'utf8')
  const tr = readFileSync(resolve(process.cwd(), 'src/renderer/src/lib/i18n-tr.ts'), 'utf8')
  for (const key of [
    'paletteTitle',
    'palettePlaceholder',
    'paletteEmpty',
    'paletteRecent',
    'cmdConnect',
    'cmdApplyProfile',
    'cmdTheme',
    'cmdLanguage',
    'languageNameTr'
  ]) {
    assert.ok(messages.includes(`${key}:`), `${key} exists`)
    assert.ok(tr.includes(`${key}:`), `${key} has a Turkish string`)
  }

  /* the styles are logical, so the LTR layer has nothing to override */
  const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/components.css'), 'utf8')
  const from = css.indexOf('.palette-launch {')
  assert.ok(from > -1, 'the palette styles exist')
  const block = css.slice(from, css.indexOf('.serverlist {', from))
  assert.ok(
    !/(margin-left|margin-right|padding-left|padding-right|border-left|border-right|text-align:\s*(left|right))/.test(block),
    'palette styles use logical properties only'
  )
  assert.ok(block.includes('z-index: 400'), 'and it sits above the modals')
  assert.ok(css.includes('.palette-launch__label'), 'the launcher has a label to hide in the icon rail')
  assert.ok(css.slice(css.indexOf('@media (max-width: 860px)')).includes('.palette-launch'), 'the rail gets an icon-only launcher')
})

test('a page action survives the page transition', () => {
  const {
    EVENT_CHECK_UPDATE,
    EVENT_OPEN_PROFILE_CAPTURE,
    EVENT_TEST_ALL_SERVERS,
    PAGE_ACTION_TTL_MS,
    requestPageAction,
    takePageAction
  } = require('../../src/renderer/src/lib/appEvents') as typeof import('../../src/renderer/src/lib/appEvents')

  const dispatched: string[] = []
  const globals = globalThis as { window?: unknown }
  globals.window = {
    dispatchEvent: (event: { type: string }) => {
      dispatched.push(event.type)
      return true
    }
  }
  try {
    for (const name of [EVENT_TEST_ALL_SERVERS, EVENT_OPEN_PROFILE_CAPTURE, EVENT_CHECK_UPDATE]) {
      assert.ok(name.startsWith('naxlo:'), `${name} is a naxlo: window event`)
    }
    assert.ok(PAGE_ACTION_TTL_MS > 300, 'the window outlives the page transition it has to cross')

    // A page that is already mounted hears the broadcast…
    requestPageAction(EVENT_TEST_ALL_SERVERS)
    assert.deepEqual(dispatched, [EVENT_TEST_ALL_SERVERS], 'the request is broadcast')
    // …and claims the parked copy, so a later remount cannot run it again.
    assert.equal(takePageAction(EVENT_TEST_ALL_SERVERS), true)
    assert.equal(takePageAction(EVENT_TEST_ALL_SERVERS), false, 'one request, one run')

    // A page that was not mounted yet claims it when it appears.
    requestPageAction(EVENT_OPEN_PROFILE_CAPTURE)
    assert.equal(takePageAction(EVENT_OPEN_PROFILE_CAPTURE), true)

    // Nothing was asked for: nothing to claim.
    assert.equal(takePageAction(EVENT_CHECK_UPDATE), false)

    // A request nobody claimed expires instead of firing on an unrelated visit.
    requestPageAction(EVENT_CHECK_UPDATE)
    assert.equal(takePageAction(EVENT_CHECK_UPDATE, Date.now() + PAGE_ACTION_TTL_MS + 1), false, 'a stale request is refused')
    assert.equal(takePageAction(EVENT_CHECK_UPDATE), false, 'and dropped rather than kept for later')
  } finally {
    delete globals.window
  }

  /* the pages answer through one hook, which subscribes once and claims on mount */
  const hook = readFileSync(resolve(process.cwd(), 'src/renderer/src/lib/usePageAction.ts'), 'utf8')
  assert.ok(hook.includes('useRef(handler)'), 'the handler lives in a ref, so one subscription is enough')
  assert.ok(hook.includes('takePageAction(name)'), 'a request made before mount is claimed on mount')
  assert.ok(hook.includes('removeEventListener'), 'and the listener is removed on unmount')
  for (const [page, event] of [
    ['src/renderer/src/pages/Servers.tsx', 'EVENT_TEST_ALL_SERVERS'],
    ['src/renderer/src/pages/Settings.tsx', 'EVENT_OPEN_PROFILE_CAPTURE'],
    ['src/renderer/src/pages/About.tsx', 'EVENT_CHECK_UPDATE']
  ]) {
    const body = readFileSync(resolve(process.cwd(), page), 'utf8')
    assert.ok(body.includes(`usePageAction(${event}`), `${page} answers ${event}`)
  }
})

test('a profile says what applying it would change', () => {
  const {
    ACCENT_LABEL,
    PROFILE_FIELD_LABEL,
    PROFILE_FIELD_ORDER,
    formatProfileValue,
    isFlagKey,
    profileDiff,
    profileServers,
    profileSummary
  } = require('../../src/renderer/src/lib/profileView') as typeof import('../../src/renderer/src/lib/profileView')
  const { PROFILE_SETTING_KEYS } = require('../../src/shared/profiles') as typeof import('../../src/shared/profiles')

  setFormatLocale('en')
  try {
    // The stub stands in for useI18n(): the module must not need React.
    const format = {
      t: (key: string) => `#${key}`,
      pick: (value: { fa: string; en: string; tr?: string }) => value.en
    }

    assert.equal(isFlagKey('blockAds'), true)
    assert.equal(isFlagKey('socksPort'), false)
    assert.equal(formatProfileValue('blockAds', true, format), '#valueOn')
    assert.equal(formatProfileValue('blockAds', false, format), '#valueOff')
    assert.equal(formatProfileValue('socksPort', 10808, format), '10808', 'a port is a number, not a switch')
    assert.equal(formatProfileValue('muxConcurrency', 12345, format), '12345', 'and it is never grouped')
    assert.equal(formatProfileValue('connectionMode', 'tun', format), '#connectionModeTun')
    assert.equal(formatProfileValue('connectionMode', 'proxy', format), '#connectionModeProxy')
    assert.equal(formatProfileValue('routeMode', 'iran-direct', format), '#routeIranDirect')
    assert.equal(formatProfileValue('routeMode', 'invented', format), 'invented', 'an unknown value is shown, not guessed')
    assert.equal(formatProfileValue('theme', 'midnight', format), 'Midnight', 'a theme is named, not an id')
    assert.equal(formatProfileValue('accent', 'rose', format), '#accentRose')
    assert.equal(formatProfileValue('accent', 'hot-pink', format), 'hot-pink')
    assert.equal(formatProfileValue('testUrl', '', format), '#valueUnset')
    assert.equal(formatProfileValue('testUrl', null, format), '#valueUnset')

    // Every field the detail list can render has a label of its own, and the
    // two mux keys do not share one there.
    for (const key of PROFILE_FIELD_ORDER) {
      assert.ok(typeof PROFILE_FIELD_LABEL[key] === 'string' && PROFILE_FIELD_LABEL[key].length > 0, `${key} has a label`)
    }
    assert.notEqual(PROFILE_FIELD_LABEL.muxEnabled, PROFILE_FIELD_LABEL.muxConcurrency, 'a switch and a count read differently')
    assert.deepEqual([...PROFILE_FIELD_ORDER.slice(0, PROFILE_SETTING_KEYS.length)], [...PROFILE_SETTING_KEYS])
    assert.deepEqual(Object.keys(ACCENT_LABEL), ['cyan', 'violet', 'emerald', 'amber', 'rose'])

    // The theme already matches, so the diff below is about the connection.
    const settings = {
      ...DEFAULT_SETTINGS,
      socksPort: 10808,
      routeMode: 'all-proxy',
      blockAds: false,
      theme: 'frost'
    } as typeof DEFAULT_SETTINGS
    const profile = {
      id: 'p_test',
      name: { fa: 'کار', en: 'Work', tr: 'Work' },
      settings: { socksPort: 20000, routeMode: 'iran-direct', blockAds: false, theme: 'frost' },
      serverIds: ['kept', 'gone'],
      activeServerId: 'kept',
      appearance: true,
      order: 0,
      appliedAt: null,
      createdAt: 1,
      updatedAt: 1
    }

    const summary = profileSummary(settings, profile)
    assert.equal(summary.changes, 2, 'the port and the routing differ; the theme already matches')
    assert.equal(summary.rebuild, true, 'both are keys the running core cannot pick up live')
    assert.equal(summary.identical, false)
    assert.equal(summary.servers, 2)

    const rows = profileDiff(settings, profile, format)
    assert.deepEqual(rows.map((row) => row.key).sort(), ['routeMode', 'socksPort'])
    const port = rows.find((row) => row.key === 'socksPort')
    assert.equal(port?.from, '10808', 'the row reads from the live settings')
    assert.equal(port?.to, '20000', 'to the stored ones')
    assert.equal(port?.rebuild, true)
    assert.equal(port?.label, PROFILE_FIELD_LABEL.socksPort)

    // A theme-only profile is a change but never a rebuild.
    const recoloured = { ...profile, settings: { ...profile.settings, socksPort: 10808, routeMode: 'all-proxy', theme: 'paper' } }
    assert.equal(profileSummary(settings, recoloured).changes, 1)
    assert.equal(profileSummary(settings, recoloured).rebuild, false)
    assert.equal(profileDiff(settings, recoloured, format)[0].to, 'Paper')

    // An identical profile reports itself as such, so the row can say "same as now".
    const identical = { ...profile, settings: { socksPort: 10808, routeMode: 'all-proxy', blockAds: false, theme: 'frost' } }
    assert.equal(profileSummary(settings, identical).identical, true)
    assert.deepEqual(profileDiff(settings, identical, format), [])

    // Servers are resolved against the vault the store already has; a deleted
    // one is reported, because applying the profile silently drops it.
    const resolved = profileServers(profile, [{ id: 'kept', name: 'Frankfurt' }])
    assert.deepEqual(resolved, [
      { id: 'kept', name: 'Frankfurt', missing: false },
      { id: 'gone', name: '', missing: true }
    ])
    assert.deepEqual(profileServers({ ...profile, serverIds: [] }, []), [])
  } finally {
    setFormatLocale('fa')
  }
})

test('the profile order is the user’s, and every edition agrees on it', () => {
  const {
    appendProfile,
    normaliseProfileList,
    normaliseProfiles,
    reorderProfileList,
    sortProfiles
  } = require('../../src/shared/profiles') as typeof import('../../src/shared/profiles')
  const { IPC } = require('../../src/shared/types') as typeof import('../../src/shared/types')

  const at = (id: string, createdAt: number, order = 0) => ({
    id,
    name: { fa: id, en: id },
    settings: {},
    serverIds: [],
    activeServerId: null,
    appearance: false,
    order,
    appliedAt: null,
    createdAt,
    updatedAt: createdAt
  })

  // Capture order is the default, and it survives a rename or an apply.
  assert.deepEqual(
    normaliseProfiles([at('new', 300), at('old', 100), at('mid', 200)]).map((profile: { id: string }) => profile.id),
    ['old', 'mid', 'new']
  )
  // A manual position wins, negative junk is clamped and a tie still breaks by time.
  // `sortProfiles` itself does not clamp — that is normalising's job — so a
  // negative position sorts first here; b and d tie on position and fall back
  // to capture time, oldest first.
  const sorted = sortProfiles([at('a', 100, 2), at('b', 50, 1), at('c', 900, -3), at('d', 10, 1)])
  assert.deepEqual(sorted.map((profile: { id: string }) => profile.id), ['c', 'd', 'b', 'a'])

  // Moving renumbers the whole list, so the stored order is the visible one.
  const list = normaliseProfileList({ profiles: [at('a', 1), at('b', 2), at('c', 3)], activeId: 'b' })
  const moved = reorderProfileList(list, 'c', -1)
  assert.deepEqual(moved?.profiles.map((profile: { id: string }) => profile.id), ['a', 'c', 'b'])
  assert.deepEqual(moved?.profiles.map((profile: { id: string; order: number }) => profile.order), [1, 2, 3])
  assert.equal(moved?.activeId, 'b', 'moving never changes what is applied')
  assert.deepEqual(moved?.profiles.map((profile: { createdAt: number }) => profile.createdAt), [1, 3, 2])

  // Both ends refuse, and an unknown id changes nothing — on the list as it was
  // captured, and again on the list as the move above left it.
  assert.equal(reorderProfileList(list, 'a', -1), null)
  assert.equal(reorderProfileList(list, 'c', 1), null)
  assert.equal(reorderProfileList(list, 'gone', -1), null)
  assert.equal(reorderProfileList(moved as typeof list, 'b', 1), null, 'already last after the move')
  assert.equal(reorderProfileList(moved as typeof list, 'a', -1), null, 'already first after the move')
  assert.deepEqual(
    reorderProfileList(moved as typeof list, 'a', 1)?.profiles.map((profile: { id: string }) => profile.id),
    ['c', 'a', 'b'],
    'and a legal move still works after the refusals'
  )
  assert.equal(reorderProfileList({ profiles: [], activeId: null }, 'a', 1), null)
  assert.equal(reorderProfileList({ profiles: [at('only', 1)], activeId: null }, 'only', 1), null, 'one profile cannot move')

  // A capture belongs at the end — and once the list is hand-ordered it stays
  // there instead of jumping above everything (order 0 sorts first).
  const appended = appendProfile(list, at('new', 4))
  assert.deepEqual(appended.profiles.map((profile: { id: string }) => profile.id), ['a', 'b', 'c', 'new'])
  assert.deepEqual(appended.profiles.map((profile: { order: number }) => profile.order), [0, 0, 0, 0])
  assert.equal(appended.activeId, 'b', 'appending does not touch what is applied')
  const ordered = reorderProfileList(appended, 'new', -1)
  assert.deepEqual(ordered?.profiles.map((profile: { id: string }) => profile.id), ['a', 'b', 'new', 'c'])
  const capturedAfterOrdering = appendProfile(ordered as typeof list, at('newest', 5))
  assert.deepEqual(
    capturedAfterOrdering.profiles.map((profile: { id: string }) => profile.id),
    ['a', 'b', 'new', 'c', 'newest'],
    'the newest profile does not steal the shortcut the user just assigned'
  )
  assert.deepEqual(
    capturedAfterOrdering.profiles.map((profile: { order: number }) => profile.order),
    [1, 2, 3, 4, 5],
    'and the whole list becomes explicitly ordered'
  )

  // A single move is enough to make an old file's order explicit, and the
  // result survives a reload because it is now stored, not inferred.
  const legacy = normaliseProfileList({ profiles: [at('a', 1), at('b', 2), at('c', 3)] })
  assert.deepEqual(legacy.profiles.map((profile: { order: number }) => profile.order), [0, 0, 0])
  const once = reorderProfileList(legacy, 'c', -1)
  assert.deepEqual(normaliseProfileList({ profiles: once?.profiles, activeId: null }).profiles.map((p: { id: string }) => p.id), ['a', 'c', 'b'])

  // Timestamps are parsed, not trusted.
  const parsed = normaliseProfiles([{ ...at('a', 1), appliedAt: 1700000000000, order: 4 }])[0] as {
    appliedAt: number | null
    order: number
  }
  assert.equal(parsed.appliedAt, 1700000000000)
  assert.equal(parsed.order, 4)
  const junk = normaliseProfiles([{ ...at('b', 1), appliedAt: 'yesterday', order: -2 }])[0] as {
    appliedAt: number | null
    order: number
  }
  assert.equal(junk.appliedAt, null, 'a stored string is not a timestamp')
  assert.equal(junk.order, 0, 'and a negative position is not a position')
  assert.equal(normaliseProfiles([{ ...at('c', 1), appliedAt: 0 }])[0].appliedAt, null, 'zero means never')

  /* the reorder channel exists in all four clients */
  const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')
  assert.equal(IPC.profilesMove, 'naxlo:profiles:move')
  assert.ok(read('src/main/ipc.ts').includes('IPC.profilesMove'), 'the main process handles it')
  assert.ok(read('src/main/lib/profiles.ts').includes('reorderProfileList'), 'through the shared rule')
  assert.ok(read('src/preload/index.ts').includes('IPC.profilesMove'), 'the preload bridge exposes it')
  assert.ok(read('tauri/ui/shim.ts').includes("'profiles_move'"), 'the Tauri shim calls it')
  const rust = read('tauri/src/commands.rs')
  assert.ok(rust.includes('pub async fn profiles_move('), 'Rust implements it')
  assert.ok(read('tauri/src/lib.rs').includes('commands::profiles_move,'), 'and registers it')

  /* the Rust mirror keeps the same fields and the same ordering rule */
  const rustProfiles = read('tauri/src/profiles.rs')
  assert.ok(rustProfiles.includes('pub order: i64'), 'a profile carries its position')
  assert.ok(rustProfiles.includes('pub applied_at: Option<i64>'), 'and when it was last applied')
  assert.ok(rustProfiles.includes('pub fn reorder('), 'with the same move rule')
  const sortFrom = rustProfiles.indexOf('fn sort_in_place')
  assert.ok(sortFrom > -1, 'and one shared sort')
  const sortBody = rustProfiles.slice(sortFrom, rustProfiles.indexOf('}', rustProfiles.indexOf('sort_by', sortFrom)))
  assert.ok(sortBody.indexOf('order') < sortBody.indexOf('created_at'), 'the manual position wins in Rust too')
  assert.ok(rustProfiles.includes('a_manual_order_beats_capture_time'), 'the rule is tested there as well')
  assert.ok(rust.includes('target.applied_at = Some(now)'), 'an apply stamps the profile')
  assert.ok(read('src/main/lib/profiles.ts').includes('appliedAt: now'), 'and so does the Electron one')

  /* the surfaces that follow the order */
  const settingsPage = read('src/renderer/src/pages/Settings.tsx')
  assert.ok(settingsPage.includes('submitMove(profile.id, -1)') && settingsPage.includes('submitMove(profile.id, 1)'), 'the card reorders')
  assert.ok(settingsPage.includes('disabled={index === 0}'), 'the first row cannot move up')
  assert.ok(settingsPage.includes('disabled={index === profiles.profiles.length - 1}'), 'and the last cannot move down')
  assert.ok(settingsPage.includes('profile-row__diff'), 'every row says what applying it would change')
  assert.ok(settingsPage.includes('profileSummary(settings, profile)'), 'computed against the live settings')
  assert.ok(settingsPage.includes('profileDetailTitle') && settingsPage.includes('profileDiff(settings, detailed, format)'), 'with a detail view behind it')
  assert.ok(settingsPage.includes('detailed.appliedAt'), 'which reports the last apply')
  assert.ok(read('src/renderer/src/lib/store.tsx').includes('window.naxlo.profiles.move('), 'the store drives it')
  assert.ok(read('src/renderer/src/App.tsx').includes('savedProfiles[index - 1]'), 'the shortcuts still read the same list')
})

test('localized messages stay in one language', () => {
  const { composeL, pickL, L } = require('../../src/shared/i18n') as typeof import('../../src/shared/i18n')

  // A localized fragment lands in every column.
  const composed = composeL(L('مهلت تمام شد', 'Timed out', 'Zaman aşımı'), {
    fa: (value) => `خطا: ${value}`,
    en: (value) => `Error: ${value}`,
    tr: (value) => `Hata: ${value}`
  })
  assert.equal(composed.fa, 'خطا: مهلت تمام شد')
  assert.equal(composed.en, 'Error: Timed out')
  assert.equal(composed.tr, 'Hata: Zaman aşımı')
  assert.ok(!/[؀-ۿ]/.test(composed.en), 'no Persian leaks into the English message')
  assert.ok(!/[؀-ۿ]/.test(composed.tr as string), 'none into the Turkish one either')

  // A technical string is the same in all three (that is correct, not a leak).
  const technical = composeL('ECONNREFUSED 127.0.0.1:10809', {
    fa: (value) => `خطا: ${value}`,
    en: (value) => `Error: ${value}`,
    tr: (value) => `Hata: ${value}`
  })
  assert.equal(technical.en, 'Error: ECONNREFUSED 127.0.0.1:10809')
  assert.equal(technical.fa, 'خطا: ECONNREFUSED 127.0.0.1:10809')

  assert.equal(composeL(null, { fa: () => 'x', en: () => 'y', tr: () => 'z' }).en, 'y')

  // Turkish without a registered translation falls back to English, and a
  // language this build does not ship falls back to Persian instead of
  // indexing a column that does not exist (which used to render `undefined`).
  const value = L('سلام', 'Hello')
  assert.equal(pickL(value, 'tr'), 'Hello')
  assert.equal(pickL(value, 'en'), 'Hello')
  assert.equal(pickL(value, 'fa'), 'سلام')
  assert.equal(pickL(value, 'de' as never), 'سلام')
  assert.equal(pickL(L('سلام', 'Hello', 'Merhaba'), 'tr'), 'Merhaba')
  assert.equal(pickL('plain', 'en'), 'plain')
  assert.equal(pickL(null, 'en'), '')
})

test('no user-facing string is left in one language only', () => {
  /* Comments are stripped before every source audit below: a comment that
     quotes the banned pattern must not fail the check, and only block comments
     are removed so string literals keep their meaning. */
  const read = (path: string): string => stripComments(readFileSync(resolve(process.cwd(), path), 'utf8'))

  // Toast titles used to be bare Persian while their bodies were localized.
  const manager = read('src/main/lib/xray/manager.ts')
  assert.ok(!manager.includes("toast('error', 'کانفیگ نامعتبر'"), 'the invalid-config title is localized')
  assert.ok(!manager.includes("toast('error', 'اتصال برقرار نشد'"), 'the connect-failed title is localized')
  for (const match of manager.matchAll(/toast\(\s*'([a-z]+)',\s*'([^']+)'/g)) {
    assert.ok(!/[؀-ۿ]/.test(match[2]), `manager.ts toast title is localized: ${match[2]}`)
  }
  assert.ok(manager.includes('portsCollide(settings)'), 'connect refuses two inbounds on one port')
  assert.ok(manager.includes('composeL(probe.error'), 'the probe error is composed per language')

  // The probe errors themselves: Persian literals used to be interpolated into
  // an English sentence, so an English user read a half-translated failure.
  const net = read('src/main/lib/net.ts')
  assert.ok(net.includes('error?: string | LString'), 'ProbeResult.error can be localized')
  for (const match of net.matchAll(/error: '([^']*[\u0600-\u06ff][^']*)'/g)) {
    assert.fail(`net.ts still has a bare Persian probe error: ${match[1]}`)
  }

  // The exit-while-connected dialog answers in Turkish too.
  const index = read('src/main/index.ts')
  assert.ok(!index.includes('faLang ?'), 'the close dialog is no longer a two-language branch')
  assert.ok(index.includes('pickL(L('), 'it goes through pickL')

  // The Rust edition mirrors the guard.
  const rustManager = read('tauri/src/manager.rs')
  assert.ok(rustManager.includes('ports_collide(&settings)'), 'Rust connect refuses a port collision')
  const rustSettings = read('tauri/src/settings.rs')
  assert.ok(rustSettings.includes('pub fn clamp_port'), 'Rust clamps ports')
  for (const field of ['accent', 'language', 'connection_mode', 'route_mode', 'log_level', 'xray_log_level']) {
    assert.ok(rustSettings.includes(`settings.${field} =`), `Rust normalises ${field}`)
  }

  // The Rust clamp lists must still match the TypeScript ones.
  const { ACCENT_IDS } = require('../../src/shared/types') as typeof import('../../src/shared/types')
  const rustAccents = [...rustSettings.matchAll(/&settings\.accent,[\s\S]*?&\[([^\]]*)\]/g)][0][1]
  assert.deepEqual(
    rustAccents.split(',').map((part) => part.trim().replace(/^"|"$/g, '')),
    ACCENT_IDS,
    'Rust clamps accents to the same list as TypeScript'
  )
  assert.ok(
    rustSettings.includes('&["all-proxy", "iran-direct", "lan-direct"]'),
    'Rust clamps route modes to the shared RouteMode union'
  )
})

test('the Windows system proxy can always be put back', () => {
  const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')
  const source = read('src/main/lib/systemProxy.ts')

  const restoreStart = source.indexOf('export async function restoreSystemProxy')
  const restore = source.slice(restoreStart, source.indexOf('export async function reconcileOnStartup', restoreStart))
  assert.ok(restoreStart > 0, 'restoreSystemProxy is there to inspect')
  // A failed restore used to delete the backup as well, so the user's own proxy
  // settings could never be recovered by anything.
  const failed = restore.indexOf('if (code !== 0) {')
  const dropped = restore.indexOf('saveBackup(null)')
  assert.ok(failed > 0 && dropped > failed, 'both branches are present')
  assert.ok(
    restore.slice(failed, dropped).includes('return'),
    'a failed restore keeps the backup instead of dropping it'
  )

  // reconcileOnStartup() was exported but never called, so none of the
  // stale-backup cases were handled after an unclean exit.
  assert.ok(read('src/main/lib/xray/manager.ts').includes('reconcileOnStartup('), 'manager.init() reconciles at startup')
  const reconcile = source.slice(source.indexOf('export async function reconcileOnStartup'))
  assert.ok(reconcile.includes('readProxyRegistry()'), 'it tells "could not read" apart from "is off"')
  assert.ok(reconcile.includes('if (ours)'), 'it restores what is still ours')
  assert.ok(reconcile.includes('if (state.applied)'), 'it leaves another application alone')

  // Script output is parsed by shape: a PowerShell warning line used to be able
  // to land where the JSON was expected.
  assert.ok(source.includes('function jsonObjects('), 'JSON is recognised by shape')
  assert.ok(!source.includes('filter(Boolean).pop()'), 'no positional guessing is left')
})

test('stats: closing a session cannot lose its record', () => {
  const source = stripComments(readFileSync(resolve(process.cwd(), 'src/main/lib/stats.ts'), 'utf8'))
  const start = source.indexOf('export function endSession')
  const endSession = source.slice(start, source.indexOf('export function touchActiveSession', start))
  assert.ok(start > 0, 'endSession is there to inspect')
  // pushSession() writes a *new* stats object; the updateVault() at the end of
  // endSession then overwrote it with the snapshot taken before the push, so a
  // session whose open record had been cleared or evicted vanished.
  assert.ok(!endSession.includes('pushSession('), 'endSession appends to the snapshot it writes')
  assert.equal(endSession.match(/updateVault\(/g)?.length, 1, 'and writes the vault exactly once')
  assert.ok(
    source.includes('active = { ...active, startedAt: Date.now(), endedAt: 0, upBytes: 0, downBytes: 0'),
    'clearing stats restarts an open session — clock and volume both start over'
  )
  // The sampler is re-baselined as well, or the next heartbeat would write the
  // pre-clear bytes straight back into the vault.
  assert.ok(source.includes('resetTraffic') || readFileSync(resolve(process.cwd(), 'src/main/ipc.ts'), 'utf8').includes('resetTraffic()'), 'and the traffic sampler is re-baselined')
})

test('toasts are announced once and stay dismissable', () => {
  const toasts = stripComments(readFileSync(resolve(process.cwd(), 'src/renderer/src/components/Toasts.tsx'), 'utf8'))
  // The stack is an aria-live region; a nested role="status" announced every
  // toast twice and cancelled the button semantics at the same time.
  assert.ok(toasts.includes('aria-live="polite"'), 'the stack is a live region')
  assert.ok(!toasts.includes('role="status"'), 'and no nested live region')
  assert.ok(toasts.includes('type="button"'), 'each toast is still a button')
  assert.ok(toasts.includes("aria-label={t('dismissToast')}"), 'with an accessible name')

  const messages = readFileSync(resolve(process.cwd(), 'src/renderer/src/lib/i18n.tsx'), 'utf8')
  assert.ok(messages.includes('dismissToast:'), 'the key exists')
  assert.ok(
    readFileSync(resolve(process.cwd(), 'src/renderer/src/lib/i18n-tr.ts'), 'utf8').includes('dismissToast:'),
    'and it has a Turkish entry'
  )
})

test('the renderer cleans up after itself', () => {
  const read = (path: string): string => stripComments(readFileSync(resolve(process.cwd(), path), 'utf8'))

  // A group latency test polled the vault every 1.5 s; leaving the page mid-test
  // used to keep that interval alive for the rest of the session.
  const servers = read('src/renderer/src/pages/Servers.tsx')
  assert.ok(servers.includes('pollRef'), 'the poll interval is tracked in a ref')
  assert.ok(servers.includes('clearInterval(pollRef.current)'), 'and cleared')
  const cleanup = servers.slice(servers.indexOf('const pollRef'))
  assert.ok(cleanup.includes('useEffect('), 'with an unmount cleanup')
  const effect = cleanup.slice(0, cleanup.indexOf('const testAll'))
  assert.ok(
    effect.includes('return () =>') || effect.includes('() => () =>'),
    'the effect returns a disposer'
  )
  assert.ok(servers.includes('} finally {'), 'testAll clears it even when the call throws')

  // Settings must be normalised on the way in, whatever the backend returned.
  const store = read('src/renderer/src/lib/store.tsx')
  assert.equal(
    store.match(/normaliseSettings\(/g)?.length,
    4,
    'load, initial boot, save and a profile apply all normalise'
  )

  // The quota bar track referenced a token that never existed.
  const components = read('src/renderer/src/styles/components.css')
  assert.ok(!components.includes('var(--surface-2)'), 'no reference to a missing token')

  // Both entry documents are hardcoded `lang="fa" dir="rtl"`, so the bundle has
  // to correct the direction before the first paint or an English user sees the
  // layout flip sideways on every launch.
  const entry = read('src/renderer/src/main.tsx')
  assert.ok(entry.includes("root.dir = lang === 'fa' ? 'rtl' : 'ltr'"), 'main.tsx pre-paints the direction')
  assert.ok(entry.includes('LANG_STORAGE_KEY'), 'from the mirrored language key')
  assert.ok(entry.includes('languageFromLocale'), 'falling back to the OS locale')
  const provider = read('src/renderer/src/lib/i18n.tsx')
  assert.ok(provider.includes('localStorage.setItem(LANG_STORAGE_KEY'), 'I18nProvider writes that key')
  assert.equal(
    read('src/shared/i18n.ts').includes("LANG_STORAGE_KEY = 'naxlo-language'"),
    true,
    'one shared key'
  )
  // The Rust edition pre-paints from the very same key.
  const tauriDoc = read('tauri/ui/index.html')
  assert.ok(tauriDoc.includes("localStorage.getItem('naxlo-language')"), 'tauri/ui/index.html reads it')
  assert.ok(tauriDoc.includes("root.setAttribute('dir'"), 'and sets the direction before React')
})

test('first launch maps the OS locale onto fa/en/tr', () => {
  assert.equal(languageFromLocale('en-US'), 'en')
  assert.equal(languageFromLocale('en-GB'), 'en')
  assert.equal(languageFromLocale('EN_us'), 'en')
  assert.equal(languageFromLocale('tr-TR'), 'tr')
  assert.equal(languageFromLocale('fa-IR'), 'fa')
  assert.equal(languageFromLocale('de-DE'), 'fa', 'any other locale keeps the Persian default')
  assert.equal(languageFromLocale(''), 'fa')
  assert.equal(languageFromLocale(null), 'fa')
  assert.equal(languageFromLocale(undefined), 'fa')
  // The default settings stay Persian: detection only runs on a first launch.
  assert.equal(DEFAULT_SETTINGS.language, 'fa')
})

test('unsupported configs carry a localized reason — no Persian in EN mode', () => {
  const ss = parseProxyLink('ss://YWVzLTI1Ni1nY206cGFzcw==@1.2.3.4:8388#ss-link')
  assert.ok(ss)
  assert.equal(ss.server.supported, false)
  const reason = ss.server.unsupportedReason
  assert.ok(typeof reason !== 'string', 'the reason must be localized, not a bare Persian string')
  if (typeof reason !== 'string') {
    assert.match(reason.en, /Shadowsocks/)
    assert.ok(!/[؀-ۿ]/.test(reason.en), 'English text must not contain Persian characters')
    assert.ok(reason.tr, 'Turkish comes from the generated table')
    // The connect-time error the UI shows is the very same localized reason.
    const message = validateConfig(ss.server)
    assert.ok(message)
    assert.equal(message.en, reason.en)
    assert.equal(message.fa, reason.fa)
  }

  const unknown = parseProxyLink('hysteria2://x@1.2.3.4:443#unknown-scheme')
  assert.ok(unknown)
  const unknownReason = unknown.server.unsupportedReason
  assert.ok(typeof unknownReason !== 'string')
  if (typeof unknownReason !== 'string') {
    assert.match(unknownReason.en, /hysteria2/)
    assert.ok(!/[؀-ۿ]/.test(unknownReason.en))
  }
})

test('vmess links are decoded from base64 JSON', () => {
  const payload = {
    v: '2',
    ps: 'VMess TE',
    add: 'vmess.example.com',
    port: '443',
    id: '2222-3333-4444',
    aid: '0',
    net: 'ws',
    tls: 'tls',
    host: 'cdn.example.com',
    path: '/vmess',
    sni: 'cdn.example.com'
  }
  const link = `vmess://${Buffer.from(JSON.stringify(payload)).toString('base64')}`
  const parsed = parseProxyLink(link)
  assert.ok(parsed)
  assert.equal(parsed.server.protocol, 'vmess')
  assert.equal(parsed.server.address, 'vmess.example.com')
  assert.equal(parsed.server.port, 443)
  assert.equal(parsed.server.network, 'ws')
  assert.equal(parsed.server.name, 'VMess TE')
})

test('unknown schemes are surfaced, not dropped', () => {
  const parsed = parseProxyLink('tuic://something@host:443#tuic')
  assert.ok(parsed)
  assert.equal(parsed.server.supported, false)
  assert.ok(parsed.server.unsupportedReason)
})

test('REALITY without a public key is rejected with a reason', () => {
  const parsed = parseProxyLink('vless://aaaa1111-2222-3333-4444-555566667777@1.2.3.4:443?security=reality&type=tcp#bad')
  assert.ok(parsed)
  assert.equal(parsed.server.supported, false)
})

test('extractLinks handles base64 payloads and remark lines', () => {
  const payload = ['# subscription', VLESS_TLS_WS, '', VLESS_REALITY].join('\n')
  const encoded = Buffer.from(payload, 'utf8').toString('base64')
  const links = extractLinks(encoded)
  assert.equal(links.length, 2)
  assert.equal(extractLinks(payload).length, 2)
})

test('tryDecodeBase64 rejects binary garbage', () => {
  assert.equal(tryDecodeBase64(Buffer.from([0, 1, 2, 3, 255, 254]).toString('base64')), null)
  const repeated = Buffer.from('vless://x'.repeat(8), 'utf8').toString('base64')
  assert.equal(tryDecodeBase64(repeated)?.startsWith('vless://'), true)
})

/* ------------------------------------------------------------ xray config */

test('builds a valid VLESS outbound with local inbounds only', () => {
  const parsed = parseProxyLink(VLESS_TLS_WS)
  assert.ok(parsed)
  const config = buildXrayConfig({ server: parsed.server, settings: DEFAULT_SETTINGS })
  const inbounds = config.inbounds as any[]
  assert.equal(inbounds.length, 2)
  assert.equal(inbounds[0].protocol, 'socks')
  assert.equal(inbounds[0].listen, '127.0.0.1')
  assert.equal(inbounds[1].protocol, 'http')
  const outbounds = config.outbounds as any[]
  assert.equal(outbounds[0].protocol, 'vless')
  assert.equal(outbounds[0].settings.vnext[0].address, 'example.server.com')
  assert.equal(outbounds[0].streamSettings.network, 'ws')
  assert.equal(outbounds[0].streamSettings.tlsSettings.serverName, 'cdn.example.com')
  assert.equal(outbounds[1].protocol, 'freedom')
  assert.equal(outbounds[2].protocol, 'blackhole')
  // Proxy mode stays driver-free: no tun inbound anywhere in the config.
  assert.equal(JSON.stringify(config).includes('tun'), false)
})

test('xray config: TUN mode adds the built-in tun inbound', () => {
  const parsed = parseProxyLink(VLESS_TLS_WS)
  assert.ok(parsed)
  const config = buildXrayConfig({ server: parsed.server, settings: { ...DEFAULT_SETTINGS, connectionMode: 'tun' } })
  const inbounds = config.inbounds as any[]
  const tun = inbounds.find((i) => i.protocol === 'tun')
  assert.ok(tun)
  assert.deepEqual(tun.settings.autoSystemRoutingTable, ['0.0.0.0/0'])
  assert.equal(tun.settings.autoOutboundsInterface, 'auto')
  assert.equal(tun.settings.gateway[0], '10.213.0.1/24')
  assert.ok(Array.isArray(tun.settings.dns) && tun.settings.dns.length > 0)
  // Local SOCKS/HTTP inbounds remain available for direct clients.
  assert.ok(inbounds.some((i) => i.protocol === 'socks'))
  assert.ok(inbounds.some((i) => i.protocol === 'http'))
  // In-TUN DNS: a `dns` outbound answers wire queries from the adapter and
  // the port-53 rule routes them to it before any other rule can.
  const outbounds = config.outbounds as any[]
  const dnsOut = outbounds.find((o) => o.protocol === 'dns')
  assert.ok(dnsOut)
  assert.equal(dnsOut.tag, 'naxlo-dns')
  const dnsSection = config.dns as any
  assert.ok(dnsSection)
  assert.equal(dnsSection.queryStrategy, 'UseIPv4')
  assert.ok(dnsSection.servers.some((s: string) => s.startsWith('https://')))
  const rules = (config.routing as any).rules as any[]
  const dnsRule = rules.find((r) => r.outboundTag === 'naxlo-dns')
  assert.ok(dnsRule)
  assert.deepEqual(dnsRule.inboundTag, ['naxlo-tun'])
  assert.equal(rules[0], dnsRule)
})

test('format: digits and units follow the active language', () => {
  setFormatLocale('en')
  assert.equal(fa(1234567), '1,234,567')
  assert.equal(minutesLabel(62), '1h 2m')
  assert.equal(minutesLabel(90), '1h 30m')
  setFormatLocale('fa')
  assert.equal(fa(1234567), '۱٬۲۳۴٬۵۶۷')
  assert.equal(minutesLabel(62), '۱ ساعت و ۲ دقیقه')
  assert.equal(minutesLabel(60), '۱ ساعت')
  setFormatLocale('tr')
  assert.equal(minutesLabel(62), '1 sa 2 dk')
  setFormatLocale('en')
})

test('speed: ladder size follows the probe rate', () => {
  assert.equal(pickSizeMb(1), 8)
  assert.equal(pickSizeMb(10), 16)
  assert.equal(pickSizeMb(40), 64)
  assert.equal(pickSizeMb(500), 100)
  assert.equal(pickSizeMb(0), SPEED_LADDER_MB[0])
  assert.equal(pickSizeMb(Number.NaN), SPEED_LADDER_MB[0])
})

test('speed: steady rate excludes the slow-start ramp', () => {
  // 8 s window with a 1.5 s ramp: 80 MiB total, 10 MiB inside the ramp.
  const mbps = steadyMbps(80 * 1024 * 1024, 10 * 1024 * 1024, 8000)
  assert.ok(Math.abs(mbps - 90.3) < 0.5, `mbps=${mbps}`)
  // A window shorter than the ramp never divides by <=0.
  assert.ok(steadyMbps(1000, 500, 100) >= 0)
})

test('speed: tele2 mirror picks the largest fitting file', () => {
  assert.equal(tele2SizeMb(8), 10)
  assert.equal(tele2SizeMb(16), 10)
  assert.equal(tele2SizeMb(32), 20)
  assert.equal(tele2SizeMb(64), 50)
  assert.equal(tele2SizeMb(100), 100)
})

test('xray config: proxy mode has no dns outbound or section', () => {
  const parsed = parseProxyLink(VLESS_TLS_WS)
  assert.ok(parsed)
  const config = buildXrayConfig({ server: parsed.server, settings: DEFAULT_SETTINGS })
  const outbounds = config.outbounds as any[]
  assert.ok(!outbounds.some((o) => o.protocol === 'dns'))
  assert.equal(config.dns, undefined)
  const rules = (config.routing as any).rules as any[]
  assert.ok(!rules.some((r) => r.outboundTag === 'naxlo-dns'))
})

test('geo: routing settings decide whether geo assets are needed', () => {
  assert.equal(needsGeoAssets({ routeMode: 'all-proxy', blockAds: false }), false)
  assert.equal(needsGeoAssets({ routeMode: 'iran-direct', blockAds: false }), true)
  assert.equal(needsGeoAssets({ routeMode: 'all-proxy', blockAds: true }), true)
  assert.ok(GEOIP_URL.endsWith('/geoip.dat'))
  assert.ok(GEOSITE_URL.endsWith('/dlc.dat'))
  assert.deepEqual([...GEO_FILES], ['geoip.dat', 'geosite.dat'])
})

test('geo: asset location prefers a core dir that already ships them', () => {
  const os = require('node:os') as typeof import('node:os')
  const fs = require('node:fs') as typeof import('node:fs')
  const dir = fs.mkdtempSync(require('node:path').join(os.tmpdir(), 'naxlo-geo-'))
  const coreDir = require('node:path').join(dir, 'core')
  const assets = require('node:path').join(dir, 'assets')
  fs.mkdirSync(coreDir, { recursive: true })
  assert.equal(geoAssetLocation(require('node:path').join(coreDir, 'xray.exe'), assets), assets)
  for (const file of GEO_FILES) fs.writeFileSync(require('node:path').join(coreDir, file), 'x'.repeat(1024))
  assert.equal(geoAssetLocation(require('node:path').join(coreDir, 'xray.exe'), assets), coreDir)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('wintun: pinned official checksum and URL', () => {
  assert.match(WINTUN_ZIP_SHA256, /^[0-9a-f]{64}$/)
  assert.equal(WINTUN_ZIP_URL, `https://www.wintun.net/builds/wintun-${WINTUN_VERSION}.zip`)
})

test('REALITY stream settings carry publicKey, shortId and spiderX', () => {
  const parsed = parseProxyLink(VLESS_REALITY)
  assert.ok(parsed)
  const config = buildXrayConfig({ server: parsed.server, settings: DEFAULT_SETTINGS })
  const reality = (config.outbounds as any[])[0].streamSettings.realitySettings
  assert.equal(reality.publicKey, 'SbVKOEMjK0sIlbwg4TIBgHoBac6VblXYYz1n6UZ8XgU')
  assert.equal(reality.shortId, '6ba85179')
  assert.equal(reality.spiderX, '/')
  assert.equal((config.outbounds as any[])[0].settings.vnext[0].users[0].flow, 'xtls-rprx-vision')
})

test('iran-direct routing adds geosite/geoip rules', () => {
  const parsed = parseProxyLink(VLESS_TLS_WS)
  assert.ok(parsed)
  const config = buildXrayConfig({
    server: parsed.server,
    settings: { ...DEFAULT_SETTINGS, routeMode: 'iran-direct', blockAds: true }
  })
  const rules = (config.routing as any).rules as any[]
  assert.ok(rules.some((r) => r.outboundTag === 'naxlo-block'))
  assert.ok(rules.some((r) => Array.isArray(r.domain) && r.domain.includes('geosite:ir')))
  assert.equal(rules[rules.length - 1].outboundTag, 'naxlo-proxy')
})

/* ------------------------------------------------------------- redaction */

test('redactor masks registered secrets and known patterns', () => {
  registerSecret('super-secret-token-123456', 'test')
  const line = 'GET /super-secret-token-123456 HTTP/1.1'
  assert.equal(redact(line).includes('super-secret-token-123456'), false)
  const vlessLine = `dialing to ${VLESS_TLS_WS}`
  assert.equal(redact(vlessLine).includes('1b6e8c2a'), false)
  const uuidLine = 'user 1b6e8c2a-4f3d-4a5b-9c1e-7d2f8a6b5c4d failed'
  assert.equal(redact(uuidLine).includes('1b6e8c2a'), false)
})

test('masking helpers keep values unrecognisable but distinguishable', () => {
  assert.equal(maskAddress('185.120.33.44'), '185.120.••.••')
  assert.equal(maskIp('203.0.113.9'), '203.0.••.••')
  assert.equal(maskMiddle('abcdefghij', 2, 2).startsWith('ab'), true)
  assert.equal(maskUrl('https://panel.example.com/sub/abcdef123456').includes('abcdef123456'), false)
})

/* ------------------------------------------------- subscription metadata */

test('parses the subscription-userinfo quota header', () => {
  const info = parseSubscriptionUserinfo(
    'upload=1073741824; download=2147483648; total=10737418240; expire=1767225600'
  )
  assert.ok(info)
  assert.equal(info.upload, 1073741824)
  assert.equal(info.download, 2147483648)
  assert.equal(info.total, 10737418240)
  assert.equal(info.expire, 1767225600)
  assert.equal(parseSubscriptionUserinfo(null), null)
  assert.equal(parseSubscriptionUserinfo('garbage'), null)
  const unlimited = parseSubscriptionUserinfo('upload=0; download=0; total=0')
  assert.ok(unlimited && unlimited.total === 0 && unlimited.expire === null)
})

test('parses the profile-title header (plain + base64)', () => {
  assert.equal(parseProfileTitle('base64:' + Buffer.from('اشتراک من').toString('base64')), 'اشتراک من')
  assert.equal(parseProfileTitle('My Plan'), 'My Plan')
  assert.equal(parseProfileTitle('   '), null)
  assert.equal(parseProfileTitle(null), null)
})

/* ---------------------------------------------------- smart server pick */

function fakeServer(patch: Partial<ServerConfig>): ServerConfig {
  return {
    id: patch.id ?? 'x',
    name: patch.name ?? 'server',
    protocol: 'vless',
    supported: true,
    address: '1.1.1.1',
    port: 443,
    credential: 'uuid',
    security: 'none',
    network: 'tcp',
    addedAt: 1,
    source: 'subscription',
    subscriptionId: null,
    latencyMs: null,
    latencyAt: null,
    ...patch
  }
}

test('auto pick prefers the fastest healthy server and honours exclusions', () => {
  const slow = fakeServer({ id: 'slow', latencyMs: 400 })
  const fast = fakeServer({ id: 'fast', latencyMs: 80 })
  const untested = fakeServer({ id: 'untested', addedAt: 5 })
  const broken = fakeServer({ id: 'broken', supported: false, latencyMs: 10 })
  const pool = [slow, fast, untested, broken]
  assert.equal(pickBestServer(pool)?.id, 'fast')
  assert.equal(pickBestServer(pool, ['fast'])?.id, 'slow')
  assert.equal(pickBestServer([untested, broken])?.id, 'untested')
  assert.equal(pickBestServer([broken]), null)
  assert.equal(pickBestServer([]), null)
})

/* ------------------------------------------------------- renderer styling */
/*
 * v1.1.0 shipped with a missing semicolon after an `@import` in global.css.
 * CSS parsed the two import lines as one broken at-rule and silently dropped
 * components.css from the bundle — the whole layout vanished. These guards
 * make that class of mistake fail the test suite instead of shipping.
 */

const stylePath = (file: string): string => resolve(process.cwd(), 'src/renderer/src/styles', file)

test('every @import in global.css is terminated with a semicolon', () => {
  const css = readFileSync(stylePath('global.css'), 'utf8')
  const imports = css.split('\n').filter((line) => line.trim().startsWith('@import'))
  assert.ok(imports.length >= 4, 'global.css should import the style layers')
  for (const line of imports) {
    assert.ok(line.trim().endsWith(';'), `unterminated import: ${line}`)
  }
  assert.ok(css.includes('components.css'), 'layout layer must stay imported')
})

test('flag stylesheet selectors match the Flag component contract', () => {
  const css = readFileSync(stylePath('flags.css'), 'utf8')
  const component = readFileSync(
    resolve(process.cwd(), 'src/renderer/src/components/Flag.tsx'),
    'utf8'
  )
  assert.ok(component.includes('data-flag='), 'Flag renders a data-flag attribute')
  assert.ok(css.includes('[data-flag="'), 'flags.css must target [data-flag="xx"]')
  assert.ok(!/^\.flag-[a-z]{2}\{/m.test(css), 'class-based flag selectors are dead code')
})

/* ------------------------------------------------------------------ stats */

test('stats: aggregation splits midnight-spanning sessions and ignores open ones', () => {
  const { aggregateStats, dayKey, formatMinutes } = require('../../src/shared/stats') as typeof import('../../src/shared/stats')
  const DAY = 86400000
  const now = Date.now()
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const t0 = today.getTime()
  const sessions = [
    {
      serverId: 'srv-a', serverName: '🇩🇪 DE-1', country: null, mode: 'proxy' as const,
      startedAt: t0 - 2 * DAY + 10 * 3600000, endedAt: t0 - 2 * DAY + 10 * 3600000 + 90 * 60000, reason: 'user'
    },
    {
      serverId: 'srv-a', serverName: '🇩🇪 DE-1', country: null, mode: 'proxy' as const,
      startedAt: t0 - 3 * 3600000, endedAt: t0 + 2 * 3600000, reason: 'user'
    },
    {
      serverId: 'srv-b', serverName: '🇫🇷 FR-9', country: null, mode: 'proxy' as const,
      startedAt: now, endedAt: 0, reason: ''
    }
  ]
  const summary = aggregateStats(sessions, 14, now)
  assert.equal(summary.totalSessions, 2, 'the open session must be ignored')
  assert.equal(summary.totalMinutes, 390)
  assert.equal(summary.avgMinutes, 195)
  assert.equal(summary.daily.length, 14)
  const byKey = new Map(summary.daily.map((d: { date: string; minutes: number }) => [d.date, d.minutes]))
  assert.equal(byKey.get(dayKey(t0 - 2 * DAY)), 90)
  assert.equal(byKey.get(dayKey(t0 - DAY)), 180, 'three hours before midnight land on the previous day')
  assert.equal(byKey.get(dayKey(t0)), 120)
  assert.equal(summary.topServers.length, 1)
  assert.equal(summary.topServers[0].serverId, 'srv-a')
  assert.equal(summary.topServers[0].sessions, 2)
  assert.equal(formatMinutes(135), '2h 15m')
  assert.equal(formatMinutes(60), '1h')
  assert.equal(formatMinutes(45), '45m')
})

test('stats: daily buckets are consecutive calendar days (DST-safe)', () => {
  const { aggregateStats } = require('../../src/shared/stats') as typeof import('../../src/shared/stats')
  for (const now of [Date.now(), new Date('2026-11-06T12:00:00').getTime(), new Date('2026-03-29T12:00:00').getTime()]) {
    const summary = aggregateStats([], 30, now)
    assert.equal(summary.daily.length, 30)
    const keys = new Set(summary.daily.map((d) => d.date))
    assert.equal(keys.size, 30, 'a DST switch must not duplicate or skip a local date')
    for (let i = 1; i < summary.daily.length; i++) {
      const prev = summary.daily[i - 1].date
      const next = new Date(`${prev}T12:00:00`)
      next.setDate(next.getDate() + 1)
      const expected = `${next.getFullYear()}-${`${next.getMonth() + 1}`.padStart(2, '0')}-${`${next.getDate()}`.padStart(2, '0')}`
      assert.equal(summary.daily[i].date, expected, `bucket ${i} must be the next calendar day`)
    }
  }
})

test('stats: the live session counts up to now, stale ones keep their heartbeat time', () => {
  const { aggregateStats } = require('../../src/shared/stats') as typeof import('../../src/shared/stats')
  const now = Date.now()
  const sessions = [
    {
      // Still running: heartbeats pushed endedAt forward but reason is empty.
      serverId: 'open', serverName: 'OPEN', country: null, mode: 'proxy' as const,
      startedAt: now - 3600000, endedAt: now - 60000, reason: ''
    },
    {
      // Crashed mid-session; startup closed it as stale at the last heartbeat.
      serverId: 'crashed', serverName: 'CRASHED', country: null, mode: 'proxy' as const,
      startedAt: now - 7200000, endedAt: now - 5400000, reason: 'stale'
    }
  ]
  const summary = aggregateStats(sessions, 14, now)
  assert.equal(summary.totalSessions, 2, 'the session that is open right now belongs to the totals')
  assert.equal(summary.totalMinutes, 90, '60 live minutes (up to now) + the 30 minutes before the crash')
  const live = summary.topServers.find((srv) => srv.serverId === 'open')
  assert.equal(live?.minutes, 60, 'the live session is timed to now, not to its last heartbeat')
  assert.equal(summary.topServers.find((srv) => srv.serverId === 'crashed')?.minutes, 30)
})

test('stats: a session that has not heartbeated yet still counts its first minutes', () => {
  const { aggregateStats, summarizeToday } = require('../../src/shared/stats') as typeof import('../../src/shared/stats')
  const now = Date.now()
  // Written with endedAt: 0 the moment the tunnel comes up.
  const sessions: SessionStat[] = [
    {
      serverId: 'fresh', serverName: 'FRESH', country: null, mode: 'tun' as const,
      startedAt: now - 300000, endedAt: 0, reason: ''
    }
  ]
  const summary = aggregateStats(sessions, 7, now)
  assert.equal(summary.totalMinutes, 5, 'endedAt: 0 must not zero the elapsed time')
  assert.equal(summary.daily[summary.daily.length - 1].sessions, 1)
  // The chart and the "Today" card must agree on the same open session.
  assert.equal(summarizeToday(sessions, [], now).minutes, summary.totalMinutes)
})

test('stats: speed samples are trimmed to the newest window', () => {
  const { trimSpeedSamples } = require('../../src/shared/stats') as typeof import('../../src/shared/stats')
  const samples = Array.from({ length: 130 }, (_, i) => ({ at: i + 1, mbps: i, ms: 10 }))
  const trimmed = trimSpeedSamples(samples, 120)
  assert.equal(trimmed.length, 120)
  assert.equal(trimmed[0].at, 11)
  assert.equal(trimmed[119].at, 130)
})

/* ------------------------------------------------------- turkish coverage */

test('every static main-process L() string has a Turkish translation', () => {
  const { TR_MAIN } = require('../../src/shared/i18n-tr-main') as typeof import('../../src/shared/i18n-tr-main')
  const { readdirSync, statSync } = require('node:fs') as typeof import('node:fs')
  const { join } = require('node:path') as typeof import('node:path')
  const files: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) walk(full)
      else if (entry.endsWith('.ts')) files.push(full)
    }
  }
  walk(resolve(process.cwd(), 'src/main'))
  const missing: string[] = []
  let checked = 0
  for (const file of files) {
    const src = readFileSync(file, 'utf8')
    // L('fa', 'en') or L("fa", "en") with optional explicit third argument.
    // Groups: 1/4 = the two strings, 7 = the comma that introduces `tr`.
    const pattern = /(?<![\w.])L\(\s*('([^'\\]|\\.)*'|"([^"\\]|\\.)*")\s*,\s*('([^'\\]|\\.)*'|"([^"\\]|\\.)*")\s*(,)?/g
    for (const match of src.matchAll(pattern)) {
      const enRaw = (match[4] ?? match[5] ?? '').trim()
      const quote = enRaw[0]
      const en = enRaw.slice(1, -1).replace(/\\(['"])/g, '$1')
      if (quote === '`') continue
      checked++
      const hasThird = Boolean(match[7])
      if (!hasThird && !(en in TR_MAIN)) missing.push(`${file}: ${en}`)
    }
  }
  assert.ok(checked >= 70, `expected to scan most L() calls, saw ${checked}`)
  assert.deepEqual(missing, [], 'strings without Turkish coverage')
})

/* ------------------------------------------------------- config inspector */

test('inspectLink accepts a valid vless reality link', () => {
  const link =
    'vless://11111111-2222-3333-4444-555555555555@1.2.3.4:443?encryption=none&security=reality&pbk=Zk3nQ7vT1mXp9wLcRbYdFgHsJaKeMiNoPqRsTuVwXyZ&sni=www.microsoft.com&type=tcp&flow=xtls-rprx-vision#IR%20Tehran'
  const report = inspectLink(link)
  assert.ok(report.ok, JSON.stringify(report.issues))
  assert.equal(report.protocol, 'vless')
  const byKey = new Map(report.fields.map((f) => [f.key, f.value]))
  assert.equal(byKey.get('address'), '1.2.3.4')
  assert.equal(byKey.get('port'), '443')
  assert.equal(byKey.get('name'), 'IR Tehran')
  assert.equal(byKey.get('network'), 'tcp')
  assert.equal(byKey.get('security'), 'reality')
  assert.equal(byKey.get('flow'), 'xtls-rprx-vision')
  // a long credential is cut in the middle, never rendered in full
  assert.equal(byKey.get('uuid'), '11111…5555')
  assert.deepEqual(
    report.issues.map((i) => i.level),
    []
  )
})

test('inspectLink flags a bad host, port and uuid', () => {
  const report = inspectLink('vless://not-a-uuid@999.1.1.1:99999?security=tls&type=ws')
  assert.equal(report.ok, false)
  const codes = report.issues.map((i) => i.text.en)
  assert.ok(codes.some((c) => c.includes('UUID is not valid')), codes.join(' | '))
  assert.ok(codes.some((c) => c.includes('Invalid port')), codes.join(' | '))
  assert.equal(report.ok, false)
  assert.equal(report.fields.find((f) => f.key === 'address')?.value, '999.1.1.1')
})

test('inspectLink rejects an unknown scheme and an empty paste', () => {
  assert.equal(inspectLink('').protocol, null)
  assert.ok(inspectLink('   ').issues.some((i) => i.text.en === 'Nothing was entered'))
  assert.ok(inspectLink('https://example.com/sub').issues.some((i) => i.text.en.includes('are supported')))
  assert.equal(inspectLink('https://example.com/sub').protocol, 'https')
})

test('inspectLink masks credentials in every reported field', () => {
  const report = inspectLink(
    'vless://11111111-2222-3333-4444-555555555555@1.2.3.4:443?security=reality&pbk=SuperSecretPublicKeyValue&type=tcp&flow=xtls-rprx-vision&sni=cdn.example-microsoft.org'
  )
  const blob = report.fields.map((f) => f.value).join(' ')
  assert.ok(!blob.includes('11111111-2222-3333-4444-555555555555'), blob)
  assert.ok(!blob.includes('SuperSecretPublicKeyValue'), blob)
  assert.ok(!blob.includes('cdn.example-microsoft.org'), blob)
  assert.ok(blob.includes('cdn.e….org'), blob)
  assert.ok(blob.includes('…'), blob)
})

test('inspectLink splits a trojan password that contains @', () => {
  const report = inspectLink('trojan://p@ssw0rd@trojan.example.com:443?security=tls&sni=trojan.example.com&type=tcp#at')
  assert.ok(report.ok, JSON.stringify(report.issues))
  assert.equal(report.protocol, 'trojan')
  assert.equal(report.fields.find((f) => f.key === 'address')?.value, 'troja….com')
  assert.equal(report.fields.find((f) => f.key === 'port')?.value, '443')
  assert.ok(
    report.fields.some((f) => f.key === 'password'),
    'the password must be reported, not swallowed by the address'
  )
  assert.ok(
    !report.issues.some((i) => i.level === 'error'),
    report.issues.map((i) => i.text.en).join(' | ')
  )
})

test('inspectLink parses vmess base64 and ss links', () => {
  const vmess = {
    v: '2',
    ps: 'vmess node',
    add: '4.5.6.7',
    port: '443',
    id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    net: 'ws',
    tls: 'tls',
    sni: 'cdn.example.com'
  }
  const encoded = Buffer.from(JSON.stringify(vmess)).toString('base64')
  const report = inspectLink('vmess://' + encoded)
  assert.ok(report.ok, JSON.stringify(report.issues))
  assert.equal(report.protocol, 'vmess')
  assert.ok(report.fields.some((f) => f.key === 'network' && f.value === 'ws'))
  assert.ok(report.fields.some((f) => f.key === 'name' && f.value === 'vmess node'))
  assert.equal(report.fields.find((f) => f.key === 'address')?.value, '4.5.6.7')

  const ss = inspectLink('ss://Y2hhY2hhMjAtaWV0Zi1wb2x5MTMwNTprZXk=@9.9.9.9:8388#ss-node')
  assert.equal(ss.protocol, 'ss')
  assert.ok(ss.ok, JSON.stringify(ss.issues))
  assert.ok(ss.fields.some((f) => f.key === 'name' && f.value === 'ss-node'))
  assert.equal(ss.fields.find((f) => f.key === 'method')?.value, 'chacha20-ietf-poly1305')
})

test('inspectLink warns about tls without sni and grpc without serviceName', () => {
  const tls = inspectLink(
    'trojan://pass@2.3.4.5:443?security=tls&type=tcp#trojan-1'
  )
  assert.ok(tls.ok, JSON.stringify(tls.issues))
  assert.ok(
    tls.issues.some((i) => i.level === 'warning' && i.text.en.toLowerCase().includes('sni')),
    tls.issues.map((i) => i.text.en).join(' | ')
  )
  assert.equal(tls.fields.find((f) => f.key === 'security')?.value, 'tls')
  assert.ok(tls.fields.some((f) => f.key === 'password'))

  const grpc = inspectLink(
    'vless://11111111-2222-3333-4444-555555555555@2.3.4.5:443?security=tls&type=grpc&sni=example.org#grpc-1'
  )
  assert.ok(
    grpc.issues.some((i) => i.text.en.includes('serviceName')),
    grpc.issues.map((i) => i.text.en).join(' | ')
  )
})

test('inspectLink handles ipv6 hosts and pins the alias tables', () => {
  const report = inspectLink(
    'vless://11111111-2222-3333-4444-555555555555@[2001:db8::1]:443?security=none&type=tcp#ipv6'
  )
  assert.ok(report.ok, JSON.stringify(report.issues))
  assert.equal(report.fields.find((f) => f.key === 'address')?.value, '2001:db8::1')
  assert.equal(report.fields.find((f) => f.key === 'port')?.value, '443')
  // the validator the deployed site ships mirrored these tables; the app's
  // copy is the source of truth now that the website lives on the host
  assert.equal(LINK_NETWORK_ALIASES.grpc, 'grpc')
  assert.equal(LINK_SECURITY_ALIASES.reality, 'reality')
  assert.equal(LINK_NETWORK_ALIASES.websocket, 'ws')
  assert.equal(LINK_SECURITY_ALIASES[''], 'none')
})

/* ---------------------------------------------------------- daily summary */

const DAY = 24 * 60 * 60 * 1000

test('summarizeToday sums open and closed sessions of the current calendar day', () => {
  const now = new Date('2026-02-03T18:00:00Z').getTime()
  const sessions: SessionStat[] = [
    { serverId: 'a', serverName: 'A', country: 'IR', mode: 'proxy', startedAt: now - 2 * 60 * 60 * 1000, endedAt: now - 90 * 60 * 1000, reason: 'manual', upBytes: 1000, downBytes: 4000 },
    { serverId: 'b', serverName: 'B', country: 'DE', mode: 'tun', startedAt: now - 30 * 60 * 1000, endedAt: 0, reason: null, upBytes: 500, downBytes: 500 },
    // A session recorded before volume tracking: no counters at all.
    { serverId: 'c', serverName: 'C', country: 'NL', mode: 'proxy', startedAt: now - 2 * DAY, endedAt: now - 2 * DAY + 5 * 60 * 1000, reason: 'manual' } as SessionStat
  ]
  const summary = summarizeToday(sessions, [], now)
  assert.equal(summary.date, '2026-02-03')
  assert.equal(summary.sessions, 2)
  // 30 min closed earlier today + 30 min still running
  assert.equal(summary.minutes, 60)
  assert.equal(summary.yesterdayMinutes, 0)
  assert.equal(summary.deltaPercent, null)
  assert.equal(summary.bestMbps, null)
  assert.equal(summary.speedSamples, 0)
  // 1 500 up / 4 500 down from today's two sessions; the third is two days old.
  assert.equal(summary.upBytes, 1500)
  assert.equal(summary.downBytes, 4500)
  assert.equal(summary.bytes, 6000)
})

test('summarizeToday reports best and average speed of today only', () => {
  const now = new Date('2026-02-03T18:00:00Z').getTime()
  const speed: SpeedSample[] = [
    { at: now - 3600 * 1000, mbps: 120.4, ms: 1800 },
    { at: now - 1800 * 1000, mbps: 340.8, ms: 420 },
    { at: now - 2 * DAY, mbps: 999, ms: 100 }
  ]
  const summary = summarizeToday([], speed, now)
  assert.equal(summary.bestMbps, 340.8)
  assert.equal(summary.avgMbps, 230.6)
  assert.equal(summary.speedSamples, 2)
})

test('summarizeToday compares against the previous day', () => {
  const now = new Date('2026-02-03T18:00:00Z').getTime()
  const sessions: SessionStat[] = [
    { serverId: 'a', serverName: 'A', country: 'IR', mode: 'proxy', startedAt: now - 60 * 60 * 1000, endedAt: now, reason: 'manual' },
    { serverId: 'b', serverName: 'B', country: 'IR', mode: 'proxy', startedAt: now - DAY - 2 * 60 * 60 * 1000, endedAt: now - DAY, reason: 'manual' }
  ]
  const summary = summarizeToday(sessions, [], now)
  assert.equal(summary.minutes, 60)
  assert.equal(summary.yesterdayMinutes, 120)
  assert.equal(summary.deltaPercent, -50)
  const days = aggregateStats(sessions, 3, now)
  assert.equal(days.daily[days.daily.length - 1].date, summary.date)
})

/* ------------------------------------------------------- session traffic */

/** Hand-build `Stat { string name = 1; int64 value = 2 }` inside field 1. */
function statMessage(name: string, value: number): number[] {
  const nameBytes = [...new TextEncoder().encode(name)]
  const body = [0x0a, ...encodeVarint(nameBytes.length), ...nameBytes, 0x10, ...encodeVarint(value)]
  return [0x0a, ...encodeVarint(body.length), ...body]
}

test('traffic: the protobuf codec reads a hand-built stats response', () => {
  const payload = Uint8Array.from([
    ...statMessage('inbound>>>naxlo-socks>>>traffic>>>uplink', 1234),
    ...statMessage('inbound>>>naxlo-socks>>>traffic>>>downlink', 98765),
    ...statMessage('inbound>>>naxlo-http>>>traffic>>>downlink', 42),
    ...statMessage('outbound>>>naxlo-proxy>>>traffic>>>downlink', 7),
    0x18,
    0x01 // an unknown field 3 (varint) must be skipped, never misread
  ])
  const counters = decodeStatList(payload)
  assert.equal(counters.length, 4)
  assert.deepEqual(counters[0], { name: 'inbound>>>naxlo-socks>>>traffic>>>uplink', value: 1234 })
  assert.deepEqual(counters[1], { name: 'inbound>>>naxlo-socks>>>traffic>>>downlink', value: 98765 })

  const totals = sumInboundCounters(counters, ['naxlo-socks', 'naxlo-http'])
  assert.deepEqual(totals, { upBytes: 1234, downBytes: 98765 + 42 }, 'only our own inbounds are summed')
  assert.equal(sumInboundCounters(counters, ['naxlo-tun']), null, 'no matching counter is null, not a fake zero')
  assert.equal(sumInboundCounters([], ['naxlo-socks']), null)
})

test('traffic: varints and the query request follow the wire format', () => {
  for (const value of [0, 1, 127, 128, 300, 16384, 2 ** 32]) {
    const encoded = encodeVarint(value)
    const read = decodeVarint(Uint8Array.from(encoded), 0)
    assert.equal(read.value, value)
    assert.equal(read.next, encoded.length)
  }
  assert.equal(decodeVarint(Uint8Array.from([0x80]), 0).next, -1, 'a truncated varint is reported, not guessed')
  assert.equal(encodeQueryStatsRequest(false).length, 0, 'an empty request asks for every counter')
  assert.deepEqual([...encodeQueryStatsRequest(true)], [0x10, 0x01])
})

test('traffic: gRPC frames reassemble across chunk boundaries', () => {
  const message = Uint8Array.from([1, 2, 3, 4, 5, 6, 7])
  const framed = frameGrpcMessage(message)
  assert.equal(framed[0], 0, 'never compressed')
  assert.equal(framed.length, message.length + 5)

  const deframer = createGrpcDeframer()
  const out: Uint8Array[] = []
  for (let i = 0; i < framed.length; i += 3) out.push(...deframer.push(framed.subarray(i, i + 3)))
  assert.equal(out.length, 1, 'three-byte chunks still produce exactly one message')
  assert.deepEqual([...out[0]], [...message])

  const compressed = frameGrpcMessage(message)
  compressed[0] = 1
  assert.deepEqual(createGrpcDeframer().push(compressed), [], 'a compressed frame is dropped, not decoded as garbage')

  const both = new Uint8Array(framed.length * 2)
  both.set(framed, 0)
  both.set(framed, framed.length)
  assert.equal(createGrpcDeframer().push(both).length, 2, 'two messages in one DATA chunk both come out')
})

test('traffic: counter names are parsed strictly', () => {
  assert.deepEqual(parseCounterName('inbound>>>naxlo-socks>>>traffic>>>uplink'), {
    kind: 'inbound',
    tag: 'naxlo-socks',
    direction: 'uplink'
  })
  assert.equal(parseCounterName('user>>>someone>>>traffic>>>downlink')?.kind, 'user')
  assert.equal(parseCounterName('inbound>>>naxlo-socks>>>traffic>>>sideways'), null)
  assert.equal(parseCounterName('inbound>>>naxlo-socks>>>uplink'), null)
  assert.equal(parseCounterName('inbound>>>>>>traffic>>>uplink'), null)
  assert.equal(parseCounterName(''), null)
})

test('traffic: interface counter parsers cover the three platforms', () => {
  const proc = parseProcNetDev(
    [
      'Inter-|   Receive                                                |  Transmit',
      ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
      '    lo: 1000      10    0    0    0     0          0         0     1000      10    0    0    0     0       0          0',
      '  eth0: 5000000   4000  0    0    0     0          0         0     2000000   3000  0    0    0     0       0          0',
      '  tun0: 700 5 0 0 0 0 0 0 900 6 0 0 0 0 0 0'
    ].join('\n')
  )
  assert.equal(proc.length, 3)
  assert.deepEqual(proc[1], { name: 'eth0', rxBytes: 5000000, txBytes: 2000000 })
  assert.deepEqual(sumInterfaces(proc), { upBytes: 2000900, downBytes: 5000700 }, 'loopback never counts')

  const bsd = parseNetstatIb(
    [
      'Name  Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll',
      'en0   1500  <Link#6>    aa:bb:cc:dd:ee:ff  10000     0    5000000     8000     0    2000000     0',
      'en0   1500  192.168.1   192.168.1.5        10000     0    5000000     8000     0    2000000     0',
      'lo0   16384 <Link#1>                          10     0       1000       10     0       1000     0',
      'utun0 1380  -                              100     0      50000      50     0      60000     0'
    ].join('\n')
  )
  assert.equal(bsd.find((i) => i.name === 'en0')?.rxBytes, 5000000, 'several address rows collapse into one interface')
  assert.equal(isCountedInterface('lo0'), false)
  assert.equal(isCountedInterface('utun0'), false, 'a tunnel helper is not double-counted')
  assert.equal(isCountedInterface('en0'), true)
  assert.deepEqual(sumInterfaces(bsd), { upBytes: 2000000, downBytes: 5000000 })

  // Windows `netstat -e`: label + Received + Sent, and the bytes row is the
  // first one. Labels are localized, so the parse has to key off shape.
  const win = parseNetstatE(
    [
      'Interface Statistics',
      '',
      '                           Received            Sent',
      '',
      'Bytes                    1234567890         987654321',
      'Unicast packets             1234567             654321',
      'Non-unicast packets           12345               5432',
      'Discards                          0                   0',
      'Errors                            0                   0',
      'Unknown protocols          24681357'
    ].join('\r\n')
  )
  assert.deepEqual(win, [{ name: 'all', rxBytes: 1234567890, txBytes: 987654321 }], 'the bytes row, not the packet rows')
  assert.equal(isCountedInterface('all'), true, 'and the pseudo-interface is summed like any other')
  assert.deepEqual(sumInterfaces(win), { upBytes: 987654321, downBytes: 1234567890 })
  assert.deepEqual(parseNetstatE('بایت                       ۱۲۳ ۴۵۶'), [], 'a row of Persian digits is not guessed at')
  assert.deepEqual(
    parseNetstatE('آمار رابط\n\n                          دریافت            ارسال\n\nبایت                    4096         2048\n'),
    [{ name: 'all', rxBytes: 4096, txBytes: 2048 }],
    'a Persian Windows still parses — the label is never matched by name'
  )
  assert.deepEqual(parseNetstatE(''), [], 'no output, no counters')
  assert.deepEqual(parseNetstatE('Received Sent\n123 456'), [], 'two bare numbers without a label are not a row')
})

test('traffic: deltas never go negative and rates are per second', () => {
  const before = [{ name: 'eth0', rxBytes: 1000, txBytes: 500 }]
  assert.deepEqual(countersDelta(before, [{ name: 'eth0', rxBytes: 3000, txBytes: 900 }]), { upBytes: 400, downBytes: 2000 })
  assert.deepEqual(countersDelta(before, [{ name: 'eth0', rxBytes: 10, txBytes: 5 }]), { upBytes: 0, downBytes: 0 }, 'a counter reset cannot erase real usage')
  assert.deepEqual(countersDelta(before, [{ name: 'wlan0', rxBytes: 99999, txBytes: 99999 }]), { upBytes: 0, downBytes: 0 }, 'a new interface is not counted from zero')
  assert.equal(bytesPerSecond(2000, 1000), 2000)
  assert.equal(bytesPerSecond(2000, 4000), 500)
  assert.equal(bytesPerSecond(-5, 1000), 0)
  assert.equal(bytesPerSecond(100, 0), 0)
})

test('traffic: the sampler prefers the core and labels a fallback an estimate', () => {
  const read = (file: string): string => stripComments(readFileSync(resolve(process.cwd(), file), 'utf8'))
  const sampler = read('src/main/lib/traffic.ts')
  assert.ok(sampler.includes('queryCoreTraffic('), 'the core is asked first')
  assert.ok(sampler.includes('if (!raw && !active.coreWorks)'), 'interfaces are read only while the core has never answered')
  assert.ok(sampler.includes("estimate: s.source === 'iface'"), 'a fallback reading is flagged as an estimate')
  assert.ok(sampler.includes('minusOffset'), 'a statistics clear re-baselines instead of resurrecting deleted bytes')

  // The Windows fallback used to start PowerShell every poll: slow enough to
  // overlap the two-second sampler, and the heaviest console window on the
  // system. `netstat -e` is one hidden ten-millisecond call.
  assert.ok(!sampler.includes('powershell'), 'the sampler never starts PowerShell')
  assert.ok(sampler.includes("runHidden('netstat', ['-e'])"), 'Windows falls back to netstat -e')
  assert.ok(sampler.includes("runHidden('netstat', ['-ib'])"), 'macOS to netstat -ib')

  const client = read('src/main/lib/xrayStats.ts')
  assert.ok(client.includes('http2.connect(`http://127.0.0.1:${port}`)'), 'the API is read over loopback h2c')
  assert.ok(client.includes('StatsService/QueryStats'), 'from the StatsService')
  assert.ok(client.includes('finish(null)'), 'and every failure degrades to null')
})

/* ------------------------------------------------------------- port issues */

test('ports: holder parsers read Windows, macOS and Linux output', () => {
  const windows = parseNetstatAno(
    [
      'Active Connections',
      '',
      '  Proto  Local Address          Foreign Address        State           PID',
      '  TCP    127.0.0.1:10808        0.0.0.0:0              LISTENING       4321',
      '  TCP    [::]:10808             [::]:0                 LISTENING       4321',
      '  TCP    127.0.0.1:10809        0.0.0.0:0              LISTENING       777',
      '  UDP    0.0.0.0:10808          *:*                                    4321',
      '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       0'
    ].join('\r\n'),
    10808
  )
  assert.deepEqual(windows, [{ pid: 4321, name: '', protocol: 'tcp' }], 'duplicates collapse and PID 0 is dropped')

  const names = parseTasklistCsv('"xray.exe","4321","Console","1","12,345 K"\n"firefox.exe","777","Console","1","200,000 K"\n')
  assert.equal(names.get(4321), 'xray.exe')
  assert.equal(names.get(777), 'firefox.exe')

  const lsof = parseLsofFields('p4321\ncxray\nn127.0.0.1:10808\np777\ncfirefox\nn*:10808\npbogus\n')
  assert.equal(lsof.length, 2, 'a record without a pid is skipped')
  assert.deepEqual(lsof[0], { pid: 4321, name: 'xray', command: '127.0.0.1:10808' })

  const inodes = parseProcNetTcpInodes(
    [
      '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
      '   0: 0100007F:2A38 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 12345 1 x',
      '   1: 0100007F:2A39 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 99999 1 x',
      '   2: 0100007F:2A38 0100007F:9C40 01 00000000:00000000 00:00000000 00000000  1000        0 55555 1 x'
    ].join('\n'),
    10808
  )
  assert.deepEqual([...inodes], ['12345'], 'only LISTEN sockets on that port (0x2A38)')
})

test('ports: suggestions stay in range and killing stays guarded', () => {
  const taken = [10809]
  const candidates = candidatePorts(10808, taken)
  assert.equal(candidates[0], 10808, 'the configured port is tried first — it may have been freed')
  assert.ok(!candidates.includes(10809), 'a taken port is never suggested')
  assert.equal(new Set(candidates).size, candidates.length, 'no duplicates')
  assert.equal(candidates.length, 12)
  assert.ok(candidates.every((port) => port >= 1024 && port <= 65535))
  assert.ok(candidates.slice(0, 8).every((port) => port < 49152), 'the OS ephemeral range comes last')
  assert.deepEqual(candidatePorts(10808, Array.from({ length: 200 }, (_, i) => 10700 + i)).length, 12, 'a crowded neighbourhood still yields twelve')

  assert.equal(isSafeToKill(4321, 999, [123]), true)
  assert.equal(isSafeToKill(999, 999), false, 'never ourselves')
  assert.equal(isSafeToKill(123, 999, [123]), false, 'never the core we spawned')
  assert.equal(isSafeToKill(1, 999), false, 'never init')
  assert.equal(isSafeToKill(0, 999), false)
  assert.equal(isSafeToKill(4.5, 999), false)

  const merged = mergeHolders([
    [{ pid: 5, name: '' }],
    [{ pid: 5, name: 'xray', command: '/usr/bin/xray run' }],
    [{ pid: 3, name: 'firefox' }],
    [{ pid: -1, name: 'junk' }]
  ])
  assert.deepEqual(merged.map((h) => h.pid), [3, 5], 'deduplicated by pid and sorted')
  assert.equal(merged.find((h) => h.pid === 5)?.name, 'xray', 'a name from any source wins')
  assert.equal(describeHolders([{ pid: 1, name: 'a' }, { pid: 2, name: '' }]), 'a (1), PID 2')
  assert.equal(describeHolders([{ pid: 1, name: 'a' }, { pid: 2, name: 'b' }, { pid: 3, name: 'c' }, { pid: 4, name: 'd' }], 2), 'a (1), b (2), +2')
  assert.equal(describeHolders([{ pid: 1, name: 'a' }, { pid: 2, name: 'b' }], 3, '، '), 'a (1)، b (2)', 'the separator is the caller’s')
})

test('xray config: the stats API opens only when a port is given', () => {
  const parsed = parseProxyLink(VLESS_TLS_WS)
  assert.ok(parsed)

  const plain = buildXrayConfig({ server: parsed.server, settings: DEFAULT_SETTINGS }) as any
  assert.equal(plain.stats, undefined, 'no stats block without an API port')
  assert.equal(plain.api, undefined)
  assert.equal(plain.policy.system.statsInboundUplink, false)
  assert.equal(JSON.stringify(plain).includes(API_INBOUND_TAG), false, 'and no API inbound')
  assert.equal(JSON.stringify(plain).includes('tun'), false)

  const withApi = buildXrayConfig({ server: parsed.server, settings: DEFAULT_SETTINGS, apiPort: 41234 }) as any
  assert.deepEqual(withApi.stats, {})
  assert.deepEqual(withApi.api, { tag: API_OUTBOUND_TAG, services: ['StatsService'] })
  const apiInbound = (withApi.inbounds as any[]).find((inbound) => inbound.tag === API_INBOUND_TAG)
  assert.ok(apiInbound, 'the API inbound exists')
  assert.equal(apiInbound.protocol, 'dokodemo-door')
  assert.equal(apiInbound.listen, '127.0.0.1', 'loopback only')
  assert.equal(apiInbound.port, 41234)
  assert.deepEqual(withApi.routing.rules[0].inboundTag, [API_INBOUND_TAG], 'routed first, so it never rides the tunnel')
  assert.equal(withApi.routing.rules[0].outboundTag, API_OUTBOUND_TAG)
  assert.equal(withApi.policy.system.statsInboundUplink, true)
  assert.equal(withApi.policy.system.statsInboundDownlink, true)
  assert.equal(withApi.policy.system.statsOutboundUplink, false, 'outbound counters stay off — nothing reads them')
  // The two user-facing inbounds are unchanged by the API addition.
  assert.equal((withApi.inbounds as any[]).filter((i) => i.protocol === 'socks' || i.protocol === 'http').length, 2)

  assert.deepEqual(trafficInboundTags('proxy'), ['naxlo-socks', 'naxlo-http'])
  assert.deepEqual(trafficInboundTags('tun'), ['naxlo-tun', 'naxlo-socks', 'naxlo-http'])
})

test('a taken port becomes a question, not just a sentence', () => {
  const read = (file: string): string => stripComments(readFileSync(resolve(process.cwd(), file), 'utf8'))

  const manager = read('src/main/lib/xray/manager.ts')
  assert.ok(manager.includes('probePort(settings.listenAddress, settings.socksPort)'), 'the SOCKS port is probed before the core starts')
  assert.ok(manager.includes('probePort(settings.listenAddress, settings.httpPort)'), 'and so is the HTTP port')
  assert.ok(manager.includes('portIssue: { port: probe.port, kind, holders: probe.holders'), 'the failure publishes the port')
  // Naming a holder means running netstat/tasklist/lsof — a console utility on
  // Windows. Doing that during the failed connect flashed a window in the
  // user's face at the exact moment the dialog was trying to ask a question.
  assert.ok(!manager.includes('findPortHolders'), 'the failure path looks nobody up')
  assert.ok(!manager.includes('describeHolders'), 'and does not name holders in the message either')
  assert.ok(manager.includes('beginTraffic({'), 'the traffic sampler starts with the tunnel')
  assert.ok(manager.includes('stats.endSession(reason, traffic'), 'and its totals are stored with the session')
  assert.ok(manager.includes('stats.endSession(\'failure\', traffic'), 'a failed connect stores them too')
  assert.ok(manager.includes('get corePid()'), 'the running core is exposed as a protected pid')
  assert.ok(!manager.includes('function portInUse'), 'the old connect-only probe is gone')

  const ipc = read('src/main/ipc.ts')
  assert.ok(ipc.includes('confirmed.has(holder.pid)'), 'only pids the user confirmed are ever touched')
  assert.ok(ipc.includes('manager.corePid'), 'the core pid is passed as protected')
  assert.ok(ipc.includes('resetTraffic()'), 'clearing the statistics re-baselines the sampler')
  assert.ok(ipc.includes('applySettingsPatch(which === '), 'picking a port goes through the normal settings path')

  const ports = read('src/main/lib/ports.ts')
  assert.ok(ports.includes('server.listen(port, host)'), 'bindability — not a connect probe — decides whether a port is free')
  assert.ok(ports.includes('isSafeToKill(holder.pid, process.pid, protectedPids)'), 'killing goes through the guard')
  const probeBody = ports.slice(
    ports.indexOf('export async function probePort'),
    ports.indexOf('export async function findPortHolders')
  )
  assert.ok(probeBody.length > 0 && probeBody.includes('canBind'), 'the probe body was found')
  assert.ok(!probeBody.includes('runHidden(') && !probeBody.includes('findPortHolders('), 'the probe itself starts no process')
  assert.ok(probeBody.includes('holders: []'), 'and answers with an empty holder list')
  assert.ok(ports.includes("runHidden('netstat', ['-ano'])"), 'one netstat call for every protocol')
  assert.ok(ports.includes("runHidden('tasklist', ['/FO', 'CSV', '/NH'])"), 'and one tasklist call for every name')
  assert.ok(!ports.includes('PID eq ${holder.pid}'), 'no per-holder process spawn')

  const ipcPorts = ipc.slice(ipc.indexOf('handle(IPC.portsProbe'), ipc.indexOf('handle(IPC.portsFree'))
  assert.ok(ipcPorts.includes('withHolders && probe.state !== '), 'holders are looked up only when the renderer asks')

  const dialog = read('src/renderer/src/components/PortIssueDialog.tsx')
  assert.ok(dialog.includes('setConfirming(true)'), 'closing a process asks a second time first')
  assert.ok(dialog.includes('ports.free('), 'and only then acts')
  assert.ok(dialog.includes('ports.autoPick('), 'moving to a free port is offered')
  assert.ok(dialog.includes('ports.dismiss('), 'and so is handling it by hand')
  assert.ok(dialog.includes('ports.probe(issue.port)'), 'a hand-freed port is re-probed before reconnecting')
  assert.ok(dialog.includes('ports.probe(issue.port, true)'), 'the holder list is fetched on the kill path only')
  assert.ok(dialog.includes('setFinding(true)'), 'with a visible "looking up" state while it runs')
  assert.ok(dialog.includes('const killDisabled = finding'), 'and nothing can be terminated before the list is on screen')
  assert.ok(dialog.includes("t('portStillBusy')"), 'and a still-taken port says so instead of failing silently')
  assert.ok(dialog.includes('reconnect()'), 'both actions reconnect afterwards')

  assert.ok(read('src/renderer/src/App.tsx').includes('<PortIssueDialog />'), 'the dialog is mounted app-wide')

  const messages = readFileSync(resolve(process.cwd(), 'src/renderer/src/lib/i18n.tsx'), 'utf8')
  const turkish = readFileSync(resolve(process.cwd(), 'src/renderer/src/lib/i18n-tr.ts'), 'utf8')
  for (const key of [
    'portIssueTitle',
    'portIssueBody',
    'portKillAction',
    'portAutoPickAction',
    'portDismissAction',
    'portKillConfirmTitle',
    'portKillConfirmBody',
    'portIssueNoHolders',
    'portFindingHolders',
    'portIssueLookupNote',
    'portRecheckAction',
    'portStillBusy',
    'statSessionVolume'
  ]) {
    assert.ok(messages.includes(`${key}:`), `${key} exists in fa/en`)
    assert.ok(turkish.includes(`${key}:`), `${key} has a Turkish entry`)
  }
})

test('the session volume readout is wired end to end', () => {
  const read = (file: string): string => stripComments(readFileSync(resolve(process.cwd(), file), 'utf8'))

  const home = read('src/renderer/src/pages/Home.tsx')
  assert.ok(home.includes("label={t('statSessionVolume')}"), 'Home shows the session-volume tile')
  assert.ok(home.includes('grid grid--5'), 'in a five-tile row')
  assert.ok(home.includes('statSessionVolumeEstimate'), 'an interface estimate is labelled as one')
  assert.ok(home.includes('state.sessionTraffic ?? null'), 'and a backend without the field reads as "not measured"')

  const stats = read('src/renderer/src/pages/Stats.tsx')
  assert.ok(stats.includes("t('statsTodayBytes')"), 'today’s volume')
  assert.ok(stats.includes("t('statsTotalBytes')"), 'and the all-time total')

  const types = readFileSync(resolve(process.cwd(), 'src/shared/types.ts'), 'utf8')
  assert.ok(types.includes('sessionTraffic: TrafficSample | null'), 'state carries the live sample')
  assert.ok(types.includes('portIssue: PortIssue | null'), 'and the actionable port conflict')
  assert.ok(types.includes('upBytes: number'), 'a session stores its volume')
  assert.ok(types.includes("trafficGet: 'naxlo:traffic:get'"), 'with IPC channels')
  assert.ok(types.includes("portsFree: 'naxlo:ports:free'"))

  const shim = readFileSync(resolve(process.cwd(), 'tauri/ui/shim.ts'), 'utf8')
  assert.ok(shim.includes('traffic:') && shim.includes('ports:'), 'the Rust edition implements the same contract')

  const vault = read('src/main/lib/secretStore.ts')
  assert.ok(vault.includes('upBytes:'), 'sessions recorded before volume tracking are read as zero')
})

test('aggregateStats splits a session volume across the days it spans', () => {
  const now = new Date('2026-02-03T12:00:00Z').getTime()
  const sessions = [
    {
      serverId: 'a',
      serverName: 'A',
      country: 'IR',
      mode: 'proxy' as const,
      startedAt: now - 36 * 60 * 60 * 1000,
      endedAt: now,
      reason: 'manual',
      upBytes: 360,
      downBytes: 720
    }
  ]
  const summary = aggregateStats(sessions, 3, now)
  assert.equal(summary.totalUpBytes, 360)
  assert.equal(summary.totalDownBytes, 720)
  assert.equal(summary.totalBytes, 1080)
  const today = summary.daily[summary.daily.length - 1]
  const yesterday = summary.daily[summary.daily.length - 2]
  // 36 h spanning two local days: 12 h yesterday, 24 h… capped by the window.
  assert.equal(today.upBytes + yesterday.upBytes, 360, 'the split still adds up to the session total')
  assert.equal(today.downBytes + yesterday.downBytes, 720)
  assert.ok(yesterday.upBytes > 0 && today.upBytes > 0, 'both days get a share')
  assert.equal(summary.topServers[0].upBytes, 360)
  assert.equal(summary.topServers[0].downBytes, 720)
})

test('nothing the app runs can flash a console window', () => {
  const root = resolve(process.cwd(), 'src/main')
  const files: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) walk(full)
      else if (full.endsWith('.ts')) files.push(full)
    }
  }
  walk(root)

  const spawning = files.filter((file) =>
    /execFileSync|execFile|spawnSync|\bspawn\(|execSync\(/.test(readFileSync(file, 'utf8'))
  )
  assert.ok(spawning.length >= 4, `the app really does run OS helpers (${spawning.length} files)`)
  for (const file of spawning) {
    const source = readFileSync(file, 'utf8')
    // Prose counts for the "is it hidden" check but not for the shell check: a
    // comment explaining why cmd.exe is banned must not trip the audit.
    const code = stripComments(source)
    const name = file.slice(root.length + 1)
    // A GUI app that starts a console utility gives it a console window unless
    // it says otherwise: that window is the black box users see flash past.
    assert.ok(
      source.includes('windowsHide: true') || source.includes("from './proc'") || source.includes("from '../proc'"),
      `${name} hides whatever it starts`
    )
    // exec/execSync take a command *string* and run it through cmd.exe, which
    // is a console app in its own right — always spawn the executable directly.
    assert.ok(!/[^.\w]exec(Sync)?\(\s*['"`]/.test(code), `${name} never runs a command string in a shell`)
    assert.ok(!code.includes('shell: true'), `${name} never asks for a shell`)
  }

  const proc = readFileSync(join(root, 'lib/proc.ts'), 'utf8')
  assert.ok(proc.includes('windowsHide: true'), 'the shared helper hides the window')
  assert.ok(proc.includes('shell: false'), 'and states the no-shell rule where it belongs')
  assert.ok(proc.includes("stdio: ['ignore', 'pipe', 'pipe']"), 'stdin is never inherited')

  // The administrator check used to be `execSync('net session')`: cmd.exe on
  // every ask, and the Settings page asks. One hidden call per run now.
  const elevate = stripComments(readFileSync(join(root, 'lib/elevate.ts'), 'utf8'))
  assert.ok(!elevate.includes('execSync('), 'the admin check does not go through cmd.exe')
  assert.ok(elevate.includes("runHiddenOkSync('net.exe', ['session'])"), 'it runs net.exe directly')
  assert.ok(elevate.includes('adminRights !== null'), 'and caches the answer — elevation cannot change without a relaunch')

  // The connect path itself must start nothing at all: the core version is
  // cached on the file's identity instead of asking xray.exe on every connect,
  // and a failure that never applied the system proxy never reads the registry
  // (which means starting PowerShell).
  const core = stripComments(readFileSync(join(root, 'lib/xray/core.ts'), 'utf8'))
  assert.ok(core.includes('versionCache.get(key)'), 'the core version is cached')
  assert.ok(core.includes('info.mtimeMs'), 'by path, size and mtime — a new binary is a new answer')
  assert.ok(core.includes('return null // a failure is not cached'), 'and a failed read is not remembered')

  const managerSource = stripComments(readFileSync(join(root, 'lib/xray/manager.ts'), 'utf8'))
  const guards = managerSource.match(/if \(getState\(\)\.systemProxyApplied\) \{/g) ?? []
  assert.equal(guards.length, 2, 'disconnect and the failure path both skip the registry read when nothing was applied')

  // A question nobody can see leaves the app looking dead: when a port issue
  // lands while the window sits hidden in the tray (an auto-connect at
  // startup), the window comes forward so the dialog can be answered.
  const index = stripComments(readFileSync(join(root, 'index.ts'), 'utf8'))
  assert.ok(index.includes('next.portIssue?.at'), 'a port issue is surfaced')
  assert.ok(index.includes('showWindow()'), 'through the existing show/focus helper')
  assert.ok(index.includes('win.isVisible() && !win.isMinimized()'), 'and only when the window is not already in front of the user')
})

test('a dialog cannot be closed by the click that opened it', () => {
  const ui = stripComments(readFileSync(resolve(process.cwd(), 'src/renderer/src/components/ui.tsx'), 'utf8'))
  // The pointer is still where the user clicked when the modal fades in under
  // it; the second half of a double-click used to land on the backdrop and
  // answer the question before it could be read.
  assert.ok(ui.includes('OPENING_GUARD_MS'), 'the modal guards its first moments')
  assert.ok(ui.includes('if (Date.now() - openedAt.current < OPENING_GUARD_MS) return'), 'backdrop clicks and Escape are ignored during them')
  assert.ok(ui.includes('if (open) openedAt.current = Date.now()'), 'measured from the moment it opened')
  assert.ok(ui.includes('onClick={requestClose}'), 'the backdrop goes through the guard')
  assert.ok(ui.includes("if (event.key === 'Escape') requestClose()"), 'and so does Escape')
  assert.ok(!/onClick=\{onClose\}/.test(ui), 'no backdrop closes without it')
})

/* ------------------------------------------------------- app self-update */

/** A release the policy can look at, without touching the network. */
function release(tag: string, options: Partial<ReleaseSummary> = {}): ReleaseSummary {
  return {
    version: normaliseVersion(tag),
    tag,
    prerelease: false,
    draft: false,
    publishedAt: 1_798_280_000_000,
    url: `https://github.com/Manixpcshot/Naxlo-tun/releases/tag/${tag}`,
    body: '',
    assets: [],
    ...options
  }
}

const PUBLISHED_ASSETS = [
  { name: 'Naxlo-Setup-1.20.5.exe', size: 126_164_109 },
  { name: 'Naxlo-Setup-1.20.5.exe.blockmap', size: 90_000 },
  { name: 'Naxlo-Portable-1.20.5.exe', size: 125_863_718 },
  { name: 'Naxlo-Rust-Setup-1.20.5.exe', size: 9_000_000 },
  { name: 'Naxlo-Rust-Setup-1.20.5.exe.sha256', size: 90 },
  { name: 'Naxlo-Rust-v1.20.5-linux-amd64.AppImage', size: 12_000_000 },
  { name: 'Naxlo-Rust-v1.20.5-linux-amd64.deb', size: 11_000_000 },
  { name: 'Naxlo-Rust-v1.20.5-macos-arm64.dmg', size: 10_000_000 },
  { name: 'Naxlo-android-v1.20.5-debug.apk', size: 30_000_000 },
  { name: 'latest.yml', size: 400 },
  { name: 'SHA256SUMS.txt', size: 900 }
]

test('update policy: versions compare by number, and a release beats its own beta', () => {
  assert.equal(normaliseVersion('v1.20.4'), '1.20.4')
  assert.equal(normaliseVersion('  V1.20.4 '), '1.20.4')
  assert.equal(compareVersions('1.20.4', '1.20.3'), 1)
  assert.equal(compareVersions('1.20.3', '1.20.4'), -1)
  assert.equal(compareVersions('v1.20.4', '1.20.4'), 0)
  assert.equal(compareVersions('1.20.10', '1.20.9'), 1, 'numeric, never lexicographic')
  assert.equal(compareVersions('1.21', '1.21.0'), 0, 'a missing part counts as zero')
  assert.equal(compareVersions('1.21.0', '1.21.0-beta.1'), 1, 'the release outranks its prerelease')
  assert.equal(compareVersions('1.21.0-beta.2', '1.21.0-beta.1'), 1)
  assert.equal(isNewer('1.20.5', '1.20.4'), true)
  assert.equal(isNewer('1.20.4', '1.20.4'), false)
  assert.equal(isNewer('', '1.20.4'), false, 'a missing version is never newer')
})

test('update policy: the channel and the skipped version decide what is offered', () => {
  const feed = [
    release('v1.21.0-beta.1', { prerelease: true }),
    release('v1.20.5'),
    release('v1.20.4'),
    release('v9.9.9', { draft: true })
  ]
  assert.equal(pickRelease(feed, { channel: 'stable', current: '1.20.4' })?.version, '1.20.5')
  assert.equal(
    pickRelease(feed, { channel: 'beta', current: '1.20.5' })?.version,
    '1.21.0-beta.1',
    'beta sees prereleases'
  )
  assert.equal(pickRelease(feed, { channel: 'stable', current: '1.20.5' }), null, 'nothing newer')
  assert.equal(
    pickRelease(feed, { channel: 'beta', current: '1.20.4' })?.version,
    '1.21.0-beta.1',
    'the newest of the channel wins'
  )
  assert.equal(
    pickRelease(feed, { channel: 'stable', current: '1.20.4', skipped: '1.20.5' }),
    null,
    'a skipped version is not offered again'
  )
  const withNewer = [...feed, release('v1.20.6')]
  assert.equal(
    pickRelease(withNewer, { channel: 'stable', current: '1.20.4', skipped: '1.20.5' })?.version,
    '1.20.6',
    'skipping one version is not a promise to stay behind forever'
  )
  assert.deepEqual([...UPDATE_CHANNELS], ['stable', 'beta'])
  assert.equal(UPDATE_CHECK_INTERVAL_MS, 6 * 60 * 60 * 1000, 'a running app re-asks every six hours')
})

test('update policy: every platform is offered its own installer', () => {
  const offered = release('v1.20.5', { assets: PUBLISHED_ASSETS })
  assert.equal(assetForPlatform(offered, 'win32')?.name, 'Naxlo-Setup-1.20.5.exe')
  assert.equal(assetForPlatform(offered, 'win32')?.size, 126_164_109, 'the size the panel shows')
  assert.equal(
    assetForPlatform(offered, 'linux')?.name,
    'Naxlo-Rust-v1.20.5-linux-amd64.AppImage',
    'Linux gets the AppImage before the deb'
  )
  assert.equal(assetForPlatform(offered, 'darwin')?.name, 'Naxlo-Rust-v1.20.5-macos-arm64.dmg')
  const windowsOnly = release('v1.20.5', {
    assets: PUBLISHED_ASSETS.filter((asset) => asset.name.endsWith('.exe') || asset.name.endsWith('.yml'))
  })
  assert.equal(assetForPlatform(windowsOnly, 'linux'), null, 'no Linux asset, no invented one')
  const portableOnly = release('v1.20.5', {
    assets: [{ name: 'Naxlo-Portable-1.20.5.exe', size: 1 }, { name: 'latest.yml', size: 1 }]
  })
  assert.equal(assetForPlatform(portableOnly, 'win32'), null, 'a portable build is not the installer')
  assert.equal(assetForPlatform(offered, 'plan9')?.name, 'Naxlo-Setup-1.20.5.exe', 'an unknown OS falls back to Windows')
})

test('update notes: the reader gets their own language, as plain text', () => {
  const body = [
    '## فارسی',
    '',
    '- اصلاح **فلاش کنسول** هنگام پرسش پورت',
    '- افزودن کانال به‌روزرسانی',
    '',
    '## English',
    '',
    '- Fixed the console flash',
    '- Added update channels',
    '',
    '```',
    'git filter-repo --path website/',
    '```'
  ].join('\n')

  assert.equal(releaseNotesSection(body, 'fa'), '- اصلاح **فلاش کنسول** هنگام پرسش پورت\n- افزودن کانال به‌روزرسانی')
  assert.ok(
    releaseNotesSection(body, 'en').startsWith('- Fixed the console flash\n- Added update channels'),
    'the last section runs to the end of the body'
  )
  assert.equal(
    releaseNotesSection(body, 'tr'),
    releaseNotesSection(body, 'en'),
    'Turkish reads the English half'
  )
  assert.ok(!releaseNotesSection(body, 'en').includes('فارسی'), 'and never the other language')
  assert.equal(releaseNotesSection('just a line', 'fa'), 'just a line', 'no headings, whole body')
  assert.equal(releaseNotesSection('   ', 'en'), '')

  const text = notesToText(body, 'en')
  assert.equal(text, '• Fixed the console flash\n• Added update channels')
  assert.ok(!text.includes('```') && !text.includes('filter-repo'), 'fenced commands never reach the panel')
  const marks = markdownToText('### Title\n\n- **bold** and `code` and [a link](https://example.com)\n\n| a | b |\n| - | - |\n| 1 | 2 |\n')
  assert.ok(marks.includes('Title'), 'headings keep their words')
  assert.ok(marks.includes('• bold and code and a link'), 'marks and link targets disappear')
  assert.ok(marks.includes('1 — 2'), 'a table row reads as «cell — cell»')
  assert.ok(!marks.includes('| - |'), 'the separator row is dropped')
})

test('update feed: malformed entries are dropped and the list is sorted', () => {
  const summaries = toReleaseSummaries([
    { tag_name: 'v1.20.4', prerelease: false, draft: false, published_at: '2026-12-24T10:31:39Z', html_url: 'u', body: 'b', assets: [{ name: 'Naxlo-Setup-1.20.4.exe', size: 126 }] },
    { tag_name: 'v1.21.0-beta.1', prerelease: true },
    { prerelease: false },
    'nonsense',
    null
  ])
  assert.equal(summaries.length, 2, 'entries without a tag are not releases')
  assert.equal(summaries[0].version, '1.21.0-beta.1', 'newest first')
  assert.equal(summaries[1].publishedAt, Date.parse('2026-12-24T10:31:39Z'))
  assert.equal(summaries[1].assets[0].size, 126)
  assert.equal(summaries[0].publishedAt, null, 'a missing date stays unknown')
  assert.deepEqual(toReleaseSummaries({ nope: true }), [], 'a non-list feed is an empty list')
})

test('the update policy survives a hand-edited settings file', () => {
  const { normaliseSettings } = require('../../src/shared/settings') as typeof import('../../src/shared/settings')
  assert.equal(normaliseSettings({}).updateChannel, 'stable')
  assert.equal(normaliseSettings({}).updateAutoDownload, true)
  assert.equal(normaliseSettings({}).updateAutoInstall, true)
  assert.equal(normaliseSettings({}).updateSkippedVersion, null)
  assert.equal(normaliseSettings({ updateChannel: 'nightly' }).updateChannel, 'stable')
  assert.equal(normaliseSettings({ updateChannel: 'beta' }).updateChannel, 'beta')
  assert.equal(normaliseSettings({ updateAutoDownload: 'yes' }).updateAutoDownload, true, 'a non-boolean keeps the default')
  assert.equal(normaliseSettings({ updateAutoInstall: false }).updateAutoInstall, false)
  assert.equal(normaliseSettings({ updateAutoDownload: false }).updateAutoDownload, false)
  assert.equal(normaliseSettings({ updateSkippedVersion: 'v1.20.4' }).updateSkippedVersion, '1.20.4')
  assert.equal(normaliseSettings({ updateSkippedVersion: '1.21.0-beta.1' }).updateSkippedVersion, '1.21.0-beta.1')
  for (const junk of ['latest', '1.20', '1.20.4.7', '1.20.4-', '', '   ', 42, null, {}]) {
    assert.equal(normaliseSettings({ updateSkippedVersion: junk }).updateSkippedVersion, null, `${String(junk)} is not a version`)
  }
})

test('the updater obeys the policy instead of downloading on its own', () => {
  const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')
  const updater = stripComments(read('src/main/lib/updater.ts'))

  assert.ok(updater.includes('autoUpdater.autoDownload = false'), 'a check decides; the download is ours to start')
  assert.ok(!/autoDownload\s*=\s*true/.test(updater), 'nothing turns autoDownload back on')
  assert.ok(updater.includes('autoUpdater.disableWebInstaller = true'), 'the browser is never part of an update')
  assert.ok(updater.includes("autoUpdater.channel = prerelease ? 'beta' : 'latest'"), 'the manifest follows the release actually offered')
  assert.ok(updater.includes("settings.updateChannel === 'beta'"), 'and the channel setting still decides what a check accepts')
  assert.ok(updater.includes('autoUpdater.autoInstallOnAppQuit = settings.updateAutoInstall'), 'installing on quit is the same switch')
  assert.ok(updater.includes('await autoUpdater.checkForUpdates()'), 'a download resolves through electron-updater first — it refuses to fetch before that')
  assert.ok(updater.includes('syncUpdateSchedule'), 'a running app re-checks on a timer')
  assert.ok(updater.includes('UPDATE_CHECK_INTERVAL_MS'), 'on the shared interval, not a private one')
  assert.ok(updater.includes("settings.autoUpdate && settings.updateAutoInstall"), 'installing stays opt-out, not opt-in')
  assert.ok(updater.includes("if (getSettings().updateAutoDownload) void downloadUpdate()"), 'downloading is a setting')
  assert.ok(updater.includes("source !== 'manual'"), 'a background check announces itself; a clicked one does not double-toast')

  // The decision and the mechanics stay in separate files, so the policy can
  // be tested without Electron.
  const decision = stripComments(read('src/main/lib/update.ts'))
  assert.ok(decision.includes('pickRelease(releases'), 'update.ts applies the shared policy')
  assert.ok(decision.includes('assetForPlatform('), 'and names this platform\'s installer')
  assert.ok(decision.includes('notesToText('), 'and reduces the notes to text')
  assert.ok(!decision.includes('function compareVersions'), 'no second version comparator')
  assert.ok(decision.includes('releases?per_page='), 'the feed lists releases, not just /latest — a beta channel needs the list')

  const ipc = stripComments(read('src/main/ipc.ts'))
  assert.ok(ipc.includes("handle(IPC.appUpdate, () => runUpdateCheck('manual'))"), 'one entry point for a check')
  assert.ok(ipc.includes('handle(IPC.appDownloadUpdate, () => downloadUpdate())'), 'and one for an explicit download')
  assert.ok(ipc.includes('applyUpdaterSettings()') && ipc.includes('syncUpdateSchedule()'), 'a settings change reaches the updater')

  const preload = read('src/preload/index.ts')
  assert.ok(preload.includes('downloadUpdate: () => invoke(IPC.appDownloadUpdate)'), 'the preload bridge exposes it')
  const shim = read('tauri/ui/shim.ts')
  assert.ok(shim.includes("downloadUpdate: () => call<boolean>('app_download_update')"), 'and so does the Rust shim')

  const tray = stripComments(read('src/main/tray.ts'))
  assert.ok(tray.includes('function updateItems('), 'the tray carries the update block')
  assert.ok(tray.includes('installNow()') && tray.includes('downloadUpdate()'), 'install and download are one click away')
  assert.ok(tray.includes("runUpdateCheck('manual')"), 'and so is a check')
})

test('the update card answers with more than a version number', () => {
  const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')
  const settings = stripComments(read('src/renderer/src/pages/Settings.tsx'))
  assert.ok(settings.includes('<Segmented<UpdateChannel>'), 'the channel is a visible choice')
  assert.ok(settings.includes('updateAutoDownload') && settings.includes('updateAutoInstall'), 'download and install are separate switches')
  assert.ok(settings.includes('updateOffer'), 'the offered release is rendered from live state')
  assert.ok(settings.includes('updateOffer.notes'), 'with its notes')
  assert.ok(settings.includes('formatBytes(updateOffer.sizeBytes)'), 'its size')
  assert.ok(settings.includes('faDate(updateOffer.publishedAt)'), 'its publication date')
  assert.ok(settings.includes('window.naxlo.app.downloadUpdate()'), 'a download button')
  assert.ok(settings.includes('patch({ updateSkippedVersion: updateOffer.version })'), 'a skip button')
  assert.ok(settings.includes('patch({ updateSkippedVersion: null })'), 'which can always be taken back')
  assert.ok(settings.includes('faRelative(state.update.lastCheckedAt)'), 'and when GitHub was last asked')
  assert.ok(settings.includes('formatBytes(state.update.bytesPerSecond)'), 'the progress row shows a speed')

  const css = stripComments(read('src/renderer/src/styles/components.css'))
  assert.ok(css.includes('.update-notes'), 'the notes have their own scrolling block')
})

test('the Rust edition applies the same update policy', () => {
  const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')
  const update = read('tauri/src/update.rs')
  assert.ok(update.includes('pub fn compare_versions'), 'Rust compares versions itself')
  assert.ok(update.includes('pub fn pick_release'), 'picks a release by channel and skip')
  assert.ok(update.includes('pub fn asset_for_platform'), 'matches this platform\'s installer')
  assert.ok(update.includes('pub fn release_notes_section') && update.includes('pub fn markdown_to_text'), 'and reads the notes')
  assert.ok(update.includes('pub fn decide'), 'the same decision the Electron edition makes')
  assert.ok(update.includes('pub async fn fetch_releases'), 'from the same feed')
  assert.ok(update.includes('releases?per_page=20'), 'listing releases, not just the latest')
  assert.ok(update.includes('#[cfg(test)]'), 'with its own unit tests')

  const settings = read('tauri/src/settings.rs')
  assert.ok(settings.includes('pub const UPDATE_CHANNELS: [&str; 2] = ["stable", "beta"];'), 'the channel list matches')
  assert.ok(settings.includes('clamp_choice(&settings.update_channel, &UPDATE_CHANNELS, "stable")'), 'an unknown channel falls back to stable')
  assert.ok(settings.includes('pub fn clamp_version_text'), 'and only a real version can be skipped')
  assert.ok(settings.includes('clamp_version_text(settings.update_skipped_version.as_deref())'), 'on every load and patch')

  const models = read('tauri/src/models.rs')
  for (const field of ['last_checked_at', 'release_url', 'notes', 'size_bytes', 'published_at', 'prerelease']) {
    assert.ok(models.includes(`pub ${field}:`), `UpdateState mirrors ${field}`)
  }
  for (const field of ['channel', 'asset_name', 'skipped', 'checked_at']) {
    assert.ok(models.includes(`pub ${field}:`), `AppUpdateInfo mirrors ${field}`)
  }

  const commands = read('tauri/src/commands.rs')
  assert.ok(commands.includes('pub async fn perform_update_check'), 'the check is shared by the command and the launch task')
  assert.ok(commands.includes('crate::update::decide('), 'and goes through the policy module')
  assert.ok(commands.includes('pub async fn app_download_update'), 'the shim\'s download call has a handler')
  assert.ok(commands.includes('s.update.last_checked_at = Some(checked_at)'), 'the answer lands in app state')

  const lib = read('tauri/src/lib.rs')
  assert.ok(lib.includes('mod update;'), 'the module is compiled in')
  assert.ok(lib.includes('commands::app_download_update,'), 'and its command is registered')
  assert.ok(lib.includes('commands::perform_update_check(&handle, true)'), 'the Rust edition checks on launch too')
})

test('the tray menu is not rebuilt by bytes it does not show', () => {
  const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')
  const tray = stripComments(read('src/main/tray.ts'))
  assert.ok(tray.includes('function menuSignature(): string'), 'the tray knows what its menu depends on')
  assert.ok(tray.includes('export function rebuildMenuIfChanged(): void'), 'and rebuilds only on a change')
  assert.ok(tray.includes('if (signature === lastSignature) return'), 'an unchanged menu costs nothing')
  // A download broadcasts progress several times a second; none of those
  // numbers appear in the tray, so none of them may be part of the signature.
  for (const field of ['bytesPerSecond', 'transferredBytes', 'totalBytes', 'progress', 'notes']) {
    const signature = tray.slice(tray.indexOf('function menuSignature'), tray.indexOf('let lastSignature'))
    assert.ok(!signature.includes(field), `progress noise must not repaint the tray: ${field}`)
  }
  assert.ok(tray.includes('lastSignature = null'), 'a tray created again starts fresh')

  const index = stripComments(read('src/main/index.ts'))
  assert.ok(index.includes('subscribeToState(() => rebuildMenuIfChanged())'), 'the state subscription is gated')
})

test('a pre-release publishes as one, with the manifest its channel reads', () => {
  const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')
  const release = read('.github/workflows/release.yml')
  assert.ok(release.includes('case "$TAG" in *-*) PRERELEASE=true ;; esac'), 'a suffixed tag is a pre-release')
  assert.ok(release.includes('--prerelease="$PRERELEASE"'), 'and GitHub is told so')
  assert.ok(release.includes('release/*.yml'), 'every manifest is uploaded, not only latest.yml')
  assert.ok(release.includes('rm -f release/builder-debug.yml'), 'and a build log is not mistaken for one')
  assert.ok(!release.includes('release/latest.yml --clobber'), 'the beta channel has a manifest to read')
})

import {
  ALLOWED_TCP_PORTS,
  DEFAULT_SERVER_PORT,
  FXA_CLIENT_ID,
  FPN_FASTEST,
  FPN_SERVER_ID,
  PASS_RENEW_MARGIN_MS,
  RECOMMENDED_CODE,
  anchorPassClaims,
  base64UrlDecode,
  candidatesFor,
  connectCandidates,
  connectRequestLine,
  evaluateFilterExpression,
  firefoxUserAgent,
  fxaStepOf,
  hawkHeader,
  hawkNormalisedString,
  hawkUrlParts,
  isAllowedPort,
  maskEmail,
  nextAccountId,
  normaliseCode,
  parseConnectResponse,
  parsePassClaims,
  parseQuotaHeaders,
  parseSocksGreeting,
  parseSocksRequest,
  passRenewAtMs,
  pickFirefoxVersion,
  quotaExhausted,
  quotaUsedFraction,
  quickStretchSalt,
  authPwInfo,
  hawkContextInfo,
  PBKDF2_ROUNDS,
  shouldSwitchAccount,
  socksMethodChoice,
  socksReply,
  versionCompare,
  type FpnCountry,
  type QuotaUsage
} from '../../src/shared/fpn'
import { fpnServerConfig } from '../../src/shared/types'
import { normaliseSettings } from '../../src/shared/settings'

/* ------------------------------------------------- Mozilla VPN (FPN) */

test('fpn: the HAWK string layout is exactly what FxA signs', () => {
  const normalised = hawkNormalisedString({
    ts: 1700000000,
    nonce: 'abc123',
    method: 'post',
    resource: '/v1/session/verify/totp?a=b',
    host: 'API.Accounts.Firefox.com',
    port: 443,
    hash: 'HASH==',
    ext: '{"certificate":"x"}'
  })
  assert.equal(
    normalised,
    [
      'hawk.1.header',
      '1700000000',
      'abc123',
      'POST',
      '/v1/session/verify/totp?a=b',
      'api.accounts.firefox.com',
      '443',
      'HASH==',
      '{"certificate":"x"}',
      ''
    ].join('\n')
  )
  // The method is upper-cased and the host lower-cased, but the resource is untouched.
  assert.ok(normalised.includes('/v1/session/verify/totp?a=b'))

  const parts = hawkUrlParts('https://oauth.accounts.firefox.com:443/v1/token')
  assert.deepEqual(parts, { host: 'oauth.accounts.firefox.com', port: 443, resource: '/v1/token' })
  assert.equal(hawkUrlParts('https://example.com').resource, '/')
  assert.equal(hawkUrlParts('https://example.com').port, 443)

  const header = hawkHeader({ id: 'ID', ts: 1, nonce: 'N', mac: 'MAC==', hash: 'H==', ext: 'E' })
  assert.equal(header, 'Hawk id="ID", ts="1", nonce="N", hash="H==", mac="MAC==", ext="E"')
})

test('fpn: the derivation labels are FxA\'s own strings', () => {
  // A single wrong byte here makes every login fail with an opaque error, so pin them.
  assert.equal(quickStretchSalt('a@b.c'), 'identity.mozilla.com/picl/v1/quickStretch:a@b.c')
  assert.equal(authPwInfo(), 'identity.mozilla.com/picl/v1/authPW')
  assert.equal(hawkContextInfo('sessionToken'), 'identity.mozilla.com/picl/v1/sessionToken')
  assert.equal(FXA_CLIENT_ID, '5882386c6d801776')
  assert.equal(PBKDF2_ROUNDS, 1000)
})

test('fpn: a drifted proxy pass is trusted for its claimed lifetime, never longer', () => {
  const receivedAt = 1_800_000_000_000
  const claims = { nbf: Math.floor(receivedAt / 1000), exp: Math.floor(receivedAt / 1000) + 600 }
  const aligned = anchorPassClaims(claims, receivedAt)
  assert.equal(aligned.anchored, false)
  assert.equal(aligned.lifetimeMs, 600_000)

  // The issuer's clock is 30 minutes ahead: without anchoring the pass looks expired.
  const drifted = anchorPassClaims(claims, receivedAt + 30 * 60_000)
  assert.equal(drifted.anchored, true)
  assert.equal(drifted.validFromMs, receivedAt + 30 * 60_000)
  // Re-anchoring must not extend past the signed expiry.
  assert.equal(drifted.expiresAtMs, claims.exp * 1000)

  // A pass with no start claim cannot be anchored, and is used as signed.
  const bare = anchorPassClaims({ exp: claims.exp }, receivedAt)
  assert.equal(bare.anchored, false)
  assert.equal(bare.expiresAtMs, claims.exp * 1000)

  const renewAt = passRenewAtMs({ validFromMs: receivedAt, expiresAtMs: receivedAt + 600_000 }, receivedAt)
  assert.equal(renewAt, receivedAt + 600_000 - PASS_RENEW_MARGIN_MS)
  // An already-expired window must not schedule a renewal in the past.
  assert.ok(passRenewAtMs({ validFromMs: receivedAt, expiresAtMs: receivedAt + 1000 }, receivedAt + 5000) >= receivedAt + 5000)
})

test('fpn: usage headers are read only when they are complete and consistent', () => {
  const unlimited = parseQuotaHeaders((name) => (name === 'x-quota-unlimited' ? 'true' : null), 0)
  assert.deepEqual(unlimited, { unlimited: true, limitBytes: 0, remainingBytes: 0, resetAtMs: null })

  const map = new Map<string, string>([
    ['x-quota-limit', String(50 * 1024 * 1024 * 1024)],
    ['x-quota-remaining', '1000'],
    ['x-quota-reset', '2026-11-01T00:00:00Z']
  ])
  const usage = parseQuotaHeaders((name) => map.get(name) ?? null, 0)
  assert.ok(usage && !usage.unlimited && usage.remainingBytes === 1000)
  assert.equal(usage?.resetAtMs, Date.parse('2026-11-01T00:00:00Z'))
  assert.equal(quotaExhausted(usage), false)
  assert.ok(quotaUsedFraction(usage) > 0.99)

  // A missing header, a negative value, or remaining > limit are all refused.
  assert.equal(parseQuotaHeaders((name) => (name === 'x-quota-limit' ? '10' : null), 0), null)
  assert.equal(
    parseQuotaHeaders(
      (name) => (name === 'x-quota-limit' ? '10' : name === 'x-quota-remaining' ? '20' : name === 'x-quota-reset' ? '1800000000' : null),
      0
    ),
    null
  )
  assert.equal(quotaExhausted(null), false)
  assert.equal(quotaUsedFraction(null), 0)
})

test('fpn: accounts fail over on a spent allowance and near the threshold', () => {
  const cap = 50 * 1024 * 1024 * 1024
  const now = 1_800_000_000_000
  const spent: QuotaUsage = { unlimited: false, limitBytes: cap, remainingBytes: 0, resetAtMs: now + 1000 }
  assert.equal(shouldSwitchAccount(spent, 90, now).reason, 'exhausted')

  const near: QuotaUsage = { unlimited: false, limitBytes: cap, remainingBytes: Math.round(cap * 0.05), resetAtMs: now + 1000 }
  assert.equal(shouldSwitchAccount(near, 90, now).reason, 'threshold')
  // A higher threshold means the same account keeps carrying traffic.
  assert.equal(shouldSwitchAccount(near, 99, now).switch, false)

  const free: QuotaUsage = { unlimited: true, limitBytes: 0, remainingBytes: 0, resetAtMs: null }
  assert.equal(shouldSwitchAccount(free, 90, now).switch, false)
  assert.equal(shouldSwitchAccount(null, 90, now).switch, false)

  assert.equal(nextAccountId(['a', 'b', 'c'], ['a', 'b', 'c'], 'a'), 'b')
  assert.equal(nextAccountId(['a', 'b', 'c'], ['a', 'b', 'c'], 'c'), 'a')
  // A disabled account is skipped entirely.
  assert.equal(nextAccountId(['a', 'b', 'c'], ['a', 'c'], 'a'), 'c')
  // With one usable account there is nowhere to go.
  assert.equal(nextAccountId(['a'], ['a'], 'a'), null)
  assert.equal(nextAccountId([], [], null), null)
})

test('fpn: the fleet flattens into CONNECT endpoints only', () => {
  const countries: FpnCountry[] = [
    {
      name: 'Recommended',
      code: RECOMMENDED_CODE,
      cities: [
        {
          name: 'Anycast',
          code: 'REC',
          servers: [
            { hostname: 'edge-any.example', port: 0, protocols: [] },
            { hostname: 'quarantined.example', quarantined: true },
            {
              hostname: 'with-protocols.example',
              port: 443,
              protocols: [
                { name: 'connect', host: 'connect.example', port: 8443, scheme: 'HTTPS' },
                { name: 'masque', host: 'masque.example', port: 443 },
                { name: 'connect', host: 'plain.example', port: 80, scheme: 'http' }
              ]
            }
          ]
        }
      ]
    },
    { name: 'Germany', code: 'de', cities: [{ name: 'Frankfurt', code: 'fra', servers: [{ hostname: 'de.example' }] }] }
  ]
  const candidates = connectCandidates(countries)
  // Quarantined, masque and plaintext entries never become candidates.
  assert.deepEqual(
    candidates.map((c) => `${c.host}:${c.port}`),
    ['edge-any.example:443', 'connect.example:8443', 'de.example:443']
  )
  assert.equal(candidates[0].recommended, true)
  assert.equal(candidates[0].port, DEFAULT_SERVER_PORT)
  assert.equal(candidates[2].countryCode, 'DE')

  // A country code, a country name and "nothing" all resolve; unknown resolves to none.
  assert.equal(candidatesFor(candidates, 'de').length, 1)
  assert.equal(candidatesFor(candidates, 'Germany').length, 1)
  assert.equal(candidatesFor(candidates, '').every((c) => c.recommended), true)
  assert.equal(candidatesFor(candidates, 'xx').length, 0)

  assert.equal(isAllowedPort(443), true)
  assert.equal(isAllowedPort(22), false)
  assert.deepEqual(ALLOWED_TCP_PORTS, [80, 443, 8080, 8443])
})

test('fpn: a filter expression we cannot evaluate fails closed', () => {
  const env = { version: '158.0', country: 'DE' }
  assert.equal(evaluateFilterExpression('', env).ok, true)
  assert.equal(evaluateFilterExpression(undefined, env).ok, true)
  assert.equal(evaluateFilterExpression('env.version|versionCompare("157.0") >= 0', env).ok, true)
  assert.equal(evaluateFilterExpression('env.version|versionCompare("159.0") >= 0', env).ok, false)
  assert.equal(evaluateFilterExpression('env.country == "DE"', env).ok, true)
  assert.equal(evaluateFilterExpression('env.country != "de"', env).ok, false)
  // A conjunction is fine; anything richer is dropped rather than guessed at.
  assert.equal(
    evaluateFilterExpression('(env.version|versionCompare("1.0") >= 0 && env.country != "US")', env).ok,
    true
  )
  const disjunction = evaluateFilterExpression('env.country == "DE" || env.country == "US"', env)
  assert.equal(disjunction.ok, false)
  assert.ok(disjunction.reason.length > 0)
  assert.equal(evaluateFilterExpression('env.something|weird("x") > 1', env).ok, false)

  assert.equal(versionCompare('158.0', '160.0a1'), -1)
  assert.equal(versionCompare('160.0a1', '158.0'), 1)
  assert.equal(versionCompare('158.0', '158.0'), 0)
  assert.equal(versionCompare('158.0.*', '158.0.9999'), 1)
  assert.equal(pickFirefoxVersion({ FIREFOX_NIGHTLY: '160.0a1', LATEST_FIREFOX_VERSION: '158.0' }), '160.0a1')
  assert.equal(pickFirefoxVersion({ LATEST_FIREFOX_VERSION: '158.0' }), '158.0')
  assert.equal(pickFirefoxVersion({ FIREFOX_NIGHTLY: 'not-a-version' }), null)
  assert.equal(pickFirefoxVersion(null), null)
})

test('fpn: the control plane impersonates a desktop Firefox', () => {
  // Android reports as Windows, because that is what the desktop product string expects.
  assert.equal(
    firefoxUserAgent('158.0.1', 'android'),
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:158.0) Gecko/20100101 Firefox/158.0'
  )
  assert.equal(firefoxUserAgent('158.0', 'windows'), firefoxUserAgent('158.0', 'android'))
  assert.ok(firefoxUserAgent('160.0a1', 'macos').includes('Macintosh; Intel Mac OS X 10.15'))
  assert.ok(firefoxUserAgent('160.0a1', 'linux').includes('X11; Linux x86_64'))
  // An unparsable version falls back to a known-good major instead of producing "rv:.0".
  assert.ok(firefoxUserAgent('garbage', 'linux').includes('rv:158.0'))
})

test('fpn: the SOCKS5 handshake is parsed byte for byte', () => {
  const greeting = parseSocksGreeting(new Uint8Array([0x05, 0x02, 0x00, 0x02]))
  assert.deepEqual(greeting?.methods, [0x00, 0x02])
  assert.equal(greeting?.consumed, 4)
  // A short buffer is not a failure yet, it is "ask me again later".
  assert.equal(parseSocksGreeting(new Uint8Array([0x05, 0x02, 0x00])), null)
  assert.equal(parseSocksGreeting(new Uint8Array([0x04, 0x01, 0x00])), null)
  assert.deepEqual(socksMethodChoice(0x00), new Uint8Array([0x05, 0x00]))

  const domain = new Uint8Array([0x05, 0x01, 0x00, 0x03, 4, 0x61, 0x62, 0x63, 0x64, 0x01, 0xbb])
  const parsed = parseSocksRequest(domain)
  assert.equal(parsed?.host, 'abcd')
  assert.equal(parsed?.port, 443)
  assert.equal(parsed?.consumed, 11)
  assert.equal(parsed?.consumed, domain.length)

  const v4 = new Uint8Array([0x05, 0x01, 0x00, 0x01, 1, 2, 3, 4, 0x00, 0x50])
  assert.deepEqual(
    { host: parseSocksRequest(v4)?.host, port: parseSocksRequest(v4)?.port },
    { host: '1.2.3.4', port: 80 }
  )
  assert.equal(parseSocksRequest(new Uint8Array([0x05, 0x01, 0x00, 0x03, 4, 0x61])), null)
  // A bound address of 0.0.0.0 is what a client expects to see echoed.
  assert.deepEqual(socksReply(0x00, '0.0.0.0', 0), new Uint8Array([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]))
  assert.equal(socksReply(0x02, 'example.com', 443)[1], 0x02)
})

test('fpn: the CONNECT exchange Fastly sees, and the answer it gives', () => {
  const request = connectRequestLine('example.com', 443, 'PASS', 'UA/1.0')
  assert.ok(request.startsWith('CONNECT example.com:443 HTTP/1.1\r\n'))
  assert.ok(request.includes('Host: example.com:443\r\n'))
  assert.ok(request.includes('Proxy-Authorization: Bearer PASS\r\n'))
  assert.ok(request.includes('User-Agent: UA/1.0\r\n'))
  assert.ok(request.endsWith('\r\n\r\n'))

  // An incomplete head is not a response yet.
  assert.equal(parseConnectResponse('HTTP/1.1 200 Connection established\r\n'), null)
  const ok = parseConnectResponse('HTTP/1.1 200 Connection established\r\nX-Quota-Limit: 10\r\n\r\nLEFTOVER')
  assert.equal(ok?.status, 200)
  assert.equal(ok?.headers.get('x-quota-limit'), '10')
  assert.equal(ok?.end, 'HTTP/1.1 200 Connection established\r\nX-Quota-Limit: 10\r\n\r\n'.length)
  assert.equal(parseConnectResponse('garbage\r\n\r\n'), null)
})

test('fpn: login steps and second-factor codes are read from the response', () => {
  assert.equal(fxaStepOf({ verified: true, sessionToken: 'x' }, true), 'signed-in')
  assert.equal(fxaStepOf({ sessionToken: 'x', verificationMethod: 'totp-2fa' }, true), 'need-totp')
  assert.equal(fxaStepOf({ sessionToken: 'x', verificationMethod: 'email' }, true), 'need-email-code')
  assert.equal(fxaStepOf({ sessionToken: 'x', verificationMethod: 'email-captcha' }, true), 'need-captcha')
  assert.equal(fxaStepOf({ sessionToken: 'x' }, true), 'need-email-link')
  assert.equal(fxaStepOf({ errno: 125 }, false), 'need-unblock-code')
  assert.equal(fxaStepOf({ errno: 138 }, false), 'need-captcha')
  assert.equal(fxaStepOf({ errno: 102 }, false), 'failed')
  assert.equal(normaliseCode(' abc 123 '), 'ABC123')
  assert.equal(maskEmail('mani@example.com'), 'm•••@example.com')
  assert.equal(base64UrlDecode('eyJhIjoxfQ'), '{"a":1}')
})

test('fpn: the exit is a server entry, and its settings are normalised', () => {
  const server = fpnServerConfig('Firefox VPN (Mozilla)')
  assert.equal(server.id, FPN_SERVER_ID)
  assert.equal(server.protocol, 'fpn')
  assert.equal(server.supported, true)
  // The bridge owns the real address and credential; the entry must not pretend otherwise.
  assert.equal(server.credential, '')
  assert.equal(server.address, 'vpn.mozilla.org')

  const settings = normaliseSettings({ fpnTransport: 'h3', fpnSwitchThresholdPercent: 10, fpnCountry: '  de  ' })
  assert.equal(settings.fpnTransport, 'h2')
  assert.equal(settings.fpnSwitchThresholdPercent, 90)
  assert.equal(settings.fpnCountry, 'de')
  assert.equal(settings.fpnAutoFailover, true)
  assert.equal(settings.fpnBridgePort, 10812)
  // A nonsense exit location is kept as text, and 'fastest' is a real choice.
  assert.equal(normaliseSettings({ fpnCountry: FPN_FASTEST }).fpnCountry, FPN_FASTEST)
})

test('fpn: Xray reaches the exit through a SOCKS hop into the bridge', () => {
  const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8')
  const config = read('src/main/lib/xray/config.ts')
  assert.ok(config.includes("if (server.protocol === 'fpn')"))
  assert.ok(config.includes("protocol: 'socks'"))
  assert.ok(config.includes("address: '127.0.0.1'"))
  // The bridge multiplexes over HTTP/2 itself; stacking Xray mux on top only adds delay.
  const fpnOutbound = config.slice(config.indexOf("if (server.protocol === 'fpn')"))
  assert.ok(fpnOutbound.slice(0, 700).includes('mux: { enabled: false, concurrency: -1 }'))
  // The bridge port reaches the builder, and the validator does not demand a credential.
  assert.ok(config.includes('fpnBridgePort?: number | null'))
  assert.ok(config.includes("if (server.protocol === 'fpn') return null"))

  const manager = read('src/main/lib/xray/manager.ts')
  assert.ok(manager.includes('await fpn.startBridge()'))
  assert.ok(manager.includes('await fpn.stopBridge()'))
  assert.ok(manager.includes('fpnBridgePort })'))

  // The bridge only ever listens on loopback, and only tunnels the allowed ports.
  const tunnel = read('src/main/lib/fpn/tunnel.ts')
  assert.ok(tunnel.includes("server.listen(this.requestedPort, '127.0.0.1'"))
  assert.ok(tunnel.includes('isAllowedPort(request.port)'))
  // The bearer credential is rendered by the shared, tested CONNECT writer.
  assert.ok(tunnel.includes('connectRequestLine(targetHost, targetPort, bearer'))
  const shared = read('src/shared/fpn.ts')
  assert.ok(shared.includes('Proxy-Authorization: Bearer ${bearer}'))
  // Credentials are rotated per tunnel, never cached in the socket.
  assert.ok(tunnel.includes('this.provider.bearer()'))
})

/* ------------------------------------------------------------------ report */

if (failures.length) {
  process.stderr.write(`\n✖ ${failures.length} test(s) failed:\n${failures.map((f) => `  - ${f}`).join('\n')}\n\n`)
  process.exit(1)
} else {
  process.stdout.write(`\n✔ ${passed} tests passed\n\n`)
}
