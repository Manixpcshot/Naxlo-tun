/**
 * Public-theme pipeline — the catalogue the app downloads at runtime.
 *
 * Built-in themes ship inside the installer. Public themes live on the
 * project's own host in the folder the website serves, so publishing one is
 * a file upload instead of a release:
 *
 *   assets-src/public/<id>.png        generated photograph (not in git)
 *     → out/public-theme/<id>.webp            the wallpaper the app paints
 *     → out/public-theme/<id>-preview.webp    the thumbnail the picker shows
 *     → out/public-theme/index.json           the catalogue entry
 *
 * The website itself no longer lives in this repository: the catalogue's home
 * is the `file/theme/` folder on the project's host, managed by the admin
 * panel. This pipeline renders a fresh seed into `out/public-theme/`
 * (git-ignored) for uploading there. The catalogue's shape is the contract
 * `src/renderer/src/lib/publicThemes.ts` validates, and the panel writes the
 * same shape with the same rules, so this script *merges*: entries for ids it
 * does not own — ones an admin published by hand — carry over untouched.
 *
 * Everything here counts against the user's standing budget: the whole theme
 * system stays under five megabytes. Each wallpaper has its own ceiling
 * because a single enormous photograph could otherwise eat the budget alone.
 *
 * Needs sharp:  npm i --no-save sharp
 * Then:         node scripts/make-public-themes.mjs
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sourceDir = join(root, 'assets-src', 'public')
const themeDir = join(root, 'out', 'public-theme')

/** The user's budget, in bytes. `publicThemes.ts` carries the same numbers. */
const BUDGET = 5_000_000
const WALLPAPER_MAX = 800_000

/**
 * One entry per photograph. `background`/`text` are pre-paint colours; `tint`
 * mixes into every glass surface and `scrim` is what sits over the photo, so
 * those two decide how much of the image survives. Picked by hand from each
 * render — the dominant hue of the photograph, and the colour it is darkest in.
 */
const THEMES = [
  {
    id: 'bazaar',
    name: { fa: 'بازار', en: 'Bazaar', tr: 'Çarşı' },
    background: '#150d06',
    text: '#f8eddf',
    tint: '232, 178, 104',
    scrim: '13, 8, 4'
  },
  {
    id: 'persian-tile',
    name: { fa: 'کاشی ایرانی', en: 'Persian tile', tr: 'Pers çinisi' },
    background: '#05161d',
    text: '#e5f6fa',
    tint: '94, 214, 226',
    scrim: '3, 12, 17'
  },
  {
    id: 'kavir-night',
    name: { fa: 'شب کویر', en: 'Desert night', tr: 'Çöl gecesi' },
    background: '#0a0917',
    text: '#edebf9',
    tint: '155, 140, 251',
    scrim: '6, 5, 14'
  },
  {
    id: 'tehran-rain',
    name: { fa: 'باران تهران', en: 'Tehran rain', tr: 'Tahran yağmuru' },
    background: '#04141a',
    text: '#e7f7f4',
    tint: '94, 222, 200',
    scrim: '3, 11, 15'
  },
  {
    id: 'alborz-snow',
    name: { fa: 'برف البرز', en: 'Alborz snow', tr: 'Elburz karı' },
    background: '#070d1a',
    text: '#e9effb',
    tint: '129, 178, 245',
    scrim: '4, 7, 15'
  },
  {
    id: 'garden',
    name: { fa: 'باغ ایرانی', en: 'Persian garden', tr: 'Pers bahçesi' },
    background: '#04150f',
    text: '#e5f6ee',
    tint: '63, 214, 164',
    scrim: '2, 11, 8'
  }
]

/** Same reasoning as the bundled wallpapers: a 1376 cut stays sharp behind a scrim. */
const WIDTH = 1376
const QUALITIES = [56, 48, 42, 36]
/** Tighter than the 800 kB the client refuses — the budget is shared. */
const WALLPAPER_TARGET = 240 * 1024
const PREVIEW_WIDTH = 360
const PREVIEW_TARGET = 48 * 1024

let sharp
try {
  sharp = (await import('sharp')).default
} catch {
  console.error('make-public-themes: `sharp` is missing — run: npm i --no-save sharp')
  process.exit(1)
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`

async function encode(source, width, qualities, target) {
  let best = null
  for (const quality of qualities) {
    const buffer = await sharp(source)
      .resize({ width })
      .webp({ quality, effort: 6 })
      .toBuffer()
    if (!best || buffer.length < best.length) best = buffer
    if (buffer.length <= target) return { buffer, quality }
  }
  return { buffer: best, quality: qualities[qualities.length - 1] }
}

mkdirSync(themeDir, { recursive: true })

if (!existsSync(sourceDir)) {
  console.error(`make-public-themes: no ${sourceDir} — nothing to encode.`)
  process.exit(1)
}

/** Keep whatever an admin published, replace only the ids this script owns. */
const catalogueFile = join(themeDir, 'index.json')
const previous = existsSync(catalogueFile) ? JSON.parse(readFileSync(catalogueFile, 'utf8')).themes ?? [] : []
const owned = new Set(THEMES.map((theme) => theme.id))
const kept = previous.filter((theme) => !owned.has(String(theme.id).toLowerCase()))

const entries = []
for (const theme of THEMES) {
  const source = join(sourceDir, `${theme.id}.png`)
  if (!existsSync(source)) {
    console.error(`make-public-themes: ${theme.id}.png is missing from assets-src/public — skipped.`)
    continue
  }

  const wallpaper = await encode(source, WIDTH, QUALITIES, WALLPAPER_TARGET)
  const preview = await encode(source, PREVIEW_WIDTH, [70, 60, 52, 44], PREVIEW_TARGET)

  if (wallpaper.buffer.length > WALLPAPER_MAX) {
    console.error(`make-public-themes: ${theme.id}.webp is ${kb(wallpaper.buffer.length)} — over the ceiling.`)
    process.exit(1)
  }

  const wallpaperFile = `${theme.id}.webp`
  const previewFile = `${theme.id}-preview.webp`
  writeFileSync(join(themeDir, wallpaperFile), wallpaper.buffer)
  writeFileSync(join(themeDir, previewFile), preview.buffer)

  entries.push({
    id: theme.id,
    name: theme.name,
    wallpaper: wallpaperFile,
    preview: previewFile,
    background: theme.background,
    text: theme.text,
    tint: theme.tint,
    scrim: theme.scrim
  })

  console.log(
    `  ${theme.id.padEnd(14)} wallpaper ${kb(wallpaper.buffer.length).padStart(9)} (q${wallpaper.quality})` +
      `  preview ${kb(preview.buffer.length).padStart(8)} (q${preview.quality})`
  )
}

// Orphan sweep: a rename must not leave a downloaded megabyte behind.
for (const file of readdirSync(themeDir)) {
  if (!file.endsWith('.webp')) continue
  const id = file.replace(/-preview\.webp$|\.webp$/, '')
  const still = [...entries, ...kept].some((theme) => String(theme.id).toLowerCase() === id)
  if (!still) {
    const path = join(themeDir, file)
    console.log(`  removing orphan ${file} (${kb(statSync(path).size)})`)
    rmSync(path)
  }
}

const themes = [...entries, ...kept]
const catalogue = { version: 1, updated: new Date().toISOString().slice(0, 10), themes }
writeFileSync(catalogueFile, `${JSON.stringify(catalogue, null, 2)}\n`)

let total = statSync(catalogueFile).size
for (const file of readdirSync(themeDir)) {
  if (file.endsWith('.webp')) total += statSync(join(themeDir, file)).size
}

console.log(`  ${themes.length} public themes, ${kb(total)} in out/public-theme/ — upload to the host's file/theme/`)
if (total > BUDGET) {
  console.error(`make-public-themes: ${kb(total)} is over the ${kb(BUDGET)} budget — refusing to write.`)
  process.exit(1)
}
console.log(`  budget ${kb(total)} of ${kb(BUDGET)} ✔`)
