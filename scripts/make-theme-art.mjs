/**
 * Theme artwork pipeline.
 *
 * Each of the ten appearance themes ships a small illustration that the
 * Settings picker shows behind its colour swatches, so a theme can be
 * recognised by mood as well as by hex value.
 *
 *   assets-src/themes/<id>.png           1024² generated master (not in git)
 *     → build/themes/art/<id>.webp        512² master, committed
 *     → src/renderer/src/assets/themes/<id>.webp   320×168 picker preview
 *
 * The 512² masters are what stays in the repository: small enough to commit,
 * large enough to re-cut the previews if the picker cards ever change shape.
 * `assets-src/` holds the original renders and is ignored.
 *
 * Needs sharp (SVG/PNG re-encoding):  npm i --no-save sharp
 * Then:                               node scripts/make-theme-art.mjs
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sourceDir = join(root, 'assets-src', 'themes')
const masterDir = join(root, 'build', 'themes', 'art')
const assetDir = join(root, 'src', 'renderer', 'src', 'assets', 'themes')

/** Mirrors `THEME_IDS` in src/shared/themes.ts (the smoke test checks both). */
const THEME_IDS = [
  'dark',
  'midnight',
  'graphite',
  'noir',
  'forest',
  'ember',
  'plum',
  'light',
  'paper',
  'frost'
]

/** Picker card preview: the card is ~110px wide and the strip 58px tall. */
const PREVIEW = { width: 320, height: 168 }
const MASTER = 512

let sharp
try {
  sharp = (await import('sharp')).default
} catch {
  console.error('make-theme-art: `sharp` is missing — run: npm i --no-save sharp')
  process.exit(1)
}

const kb = (file) => `${(statSync(file).size / 1024).toFixed(1)} kB`

mkdirSync(masterDir, { recursive: true })
mkdirSync(assetDir, { recursive: true })

// Drop previews for themes that no longer exist, so a renamed palette cannot
// leave an orphaned asset behind.
for (const stale of readdirSync(assetDir).filter((name) => !THEME_IDS.includes(name.replace(/\.webp$/, '')))) {
  rmSync(join(assetDir, stale))
  console.log(`removed orphan ${stale}`)
}

let total = 0
for (const id of THEME_IDS) {
  const source = join(sourceDir, `${id}.png`)
  const master = join(masterDir, `${id}.webp`)

  // 1. master — regenerate whenever a fresh source render is available
  if (existsSync(source)) {
    await sharp(source)
      .resize(MASTER, MASTER, { fit: 'cover' })
      .webp({ quality: 88 })
      .toFile(master)
  } else if (!existsSync(master)) {
    console.error(`make-theme-art: no source or master for "${id}"`)
    process.exit(1)
  }

  // 2. preview — cut from the master, not the source, so the committed master
  //    is always what shipped
  const preview = join(assetDir, `${id}.webp`)
  await sharp(master)
    .resize(PREVIEW.width, PREVIEW.height, { fit: 'cover', position: 'centre' })
    .webp({ quality: 76 })
    .toFile(preview)

  total += statSync(preview).size
  console.log(`${id.padEnd(9)} master ${kb(master).padStart(9)}   preview ${kb(preview).padStart(8)}`)
}

console.log(`\n${THEME_IDS.length} previews, ${(total / 1024).toFixed(1)} kB total`)
