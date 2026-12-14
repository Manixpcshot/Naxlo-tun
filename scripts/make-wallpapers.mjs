/**
 * Photo-theme wallpaper pipeline.
 *
 * The six photo themes ("تم‌های تصویری") are the only themes whose background
 * is an actual photograph instead of a flat palette, so they ship a wide
 * render that the app draws behind the glass surfaces. The generated source
 * stays in `assets-src/` (ignored); what the app bundles is committed:
 *
 *   assets-src/wallpapers/<id>.png               generated render (not in git)
 *     → src/renderer/src/assets/wallpapers/<id>.webp   the bundled background
 *
 * The picker preview and the Android tile for the same id are cut by
 * `scripts/make-theme-art.mjs`, which reads the bundled background as its
 * master for photo ids — so the preview is literally the photo.
 *
 * Needs sharp:  npm i --no-save sharp
 * Then:         node scripts/make-wallpapers.mjs
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sourceDir = join(root, 'assets-src', 'wallpapers')
const assetDir = join(root, 'src', 'renderer', 'src', 'assets', 'wallpapers')

/** Mirrors `PHOTO_THEME_IDS` in src/shared/themes.ts (the smoke test checks both). */
const WALLPAPER_IDS = [
  'skyline',
  'aurora',
  'damavand',
  'dune',
  'caspian',
  'hyrcanian'
]

/**
 * The window is usually between 1280 and 1920 px wide, and the photo always
 * sits behind a dark scrim, so a 1376-wide cut at q58 stays sharp where it
 * shows. Busy photos (fog between a hundred trunks) need less: the encoder
 * steps down until the file lands under the smoke test's budget (160 kB).
 */
const WIDTH = 1376
const QUALITIES = [58, 50, 44, 38]
const BUDGET = 160 * 1024

let sharp
try {
  sharp = (await import('sharp')).default
} catch {
  console.error('make-wallpapers: `sharp` is missing — run: npm i --no-save sharp')
  process.exit(1)
}

const kb = (file) => `${(statSync(file).size / 1024).toFixed(1)} kB`

mkdirSync(assetDir, { recursive: true })

// Drop backgrounds for photo themes that no longer exist, so a rename cannot
// leave a bundled megabyte behind.
for (const stale of readdirSync(assetDir).filter((name) => !WALLPAPER_IDS.includes(name.replace(/\.webp$/, '')))) {
  rmSync(join(assetDir, stale))
  console.log(`removed orphan ${stale}`)
}

let total = 0
for (const id of WALLPAPER_IDS) {
  const source = join(sourceDir, `${id}.png`)
  const out = join(assetDir, `${id}.webp`)
  if (!existsSync(source)) {
    console.error(`make-wallpapers: no generated render for "${id}" at ${source}`)
    process.exit(1)
  }
  await sharp(source)
    .resize(WIDTH, undefined, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITIES[0], effort: 6 })
    .toFile(out)
  for (const quality of QUALITIES.slice(1)) {
    if (statSync(out).size <= BUDGET) break
    await sharp(source)
      .resize(WIDTH, undefined, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality, effort: 6 })
      .toFile(out)
    console.log(`  (${id}: stepped down to q${quality})`)
  }
  total += statSync(out).size
  console.log(`${id.padEnd(10)} ${kb(out).padStart(9)}`)
}

console.log(`\n${WALLPAPER_IDS.length} wallpapers, ${(total / 1024).toFixed(1)} kB total`)
