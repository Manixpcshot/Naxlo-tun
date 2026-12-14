/**
 * Per-theme application icons.
 *
 * The brand mark (`build/icon-source.svg`) keeps its exact geometry in every
 * theme; only its palette follows the appearance setting, so a themed window
 * or tray icon is still unmistakably Naxlo. Each theme contributes a tile
 * gradient, a beam hue and the highlight/shadow colours that read on it.
 *
 *   build/themes/<id>.png          256²  window / taskbar icon
 *   build/themes/<id>-tray.png      32²  tray (1×)
 *   build/themes/<id>-tray@2x.png   64²  tray (2×)
 *
 * PNGs only: Electron converts them for the shell, and shipping ten ICO
 * stacks would add ~500 kB for no visible gain. `dark` matches the brand
 * master exactly, so the shipped default icon is unchanged.
 *
 * Needs sharp:  npm i --no-save sharp
 * Then:         node scripts/make-theme-icons.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const build = join(root, 'build')
const outDir = join(build, 'themes')

let sharp
try {
  sharp = (await import('sharp')).default
} catch {
  console.error('make-theme-icons: `sharp` is missing — run: npm i --no-save sharp')
  process.exit(1)
}

/**
 * One palette per theme, keyed by the role each source colour plays.
 * Mirrors `THEME_IDS` / `swatch` in src/shared/themes.ts.
 */
const PALETTES = {
  dark: {
    tileTop: '#0c1018', tileMid: '#07090d', tileBottom: '#04050a',
    line: '#7deaf7', beamLight: '#a5f3fc', beamMid: '#22d3ee', beamDeep: '#0891b2',
    tint: '#9b8cfb', highlightSoft: '#eafcff', highlightCore: '#f4feff', nodeCore: '#f2feff',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#07090d', trayBeamLight: '#a5f3fc', trayBeamDeep: '#22d3ee',
},
  midnight: {
    tileTop: '#0b1226', tileMid: '#060a18', tileBottom: '#03050c',
    line: '#7fb0ff', beamLight: '#bfdbfe', beamMid: '#3b82f6', beamDeep: '#1d4ed8',
    tint: '#818cf8', highlightSoft: '#e0edff', highlightCore: '#f0f7ff', nodeCore: '#f4f9ff',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#060a18', trayBeamLight: '#bfdbfe', trayBeamDeep: '#3b82f6',
},
  graphite: {
    tileTop: '#141417', tileMid: '#0d0d10', tileBottom: '#08080a',
    line: '#b9bec7', beamLight: '#e8eaee', beamMid: '#9aa2ad', beamDeep: '#5b6472',
    tint: '#8b93a1', highlightSoft: '#f2f4f7', highlightCore: '#fbfcfd', nodeCore: '#ffffff',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#0d0d10', trayBeamLight: '#e8eaee', trayBeamDeep: '#9aa2ad',
},
  noir: {
    tileTop: '#101010', tileMid: '#080808', tileBottom: '#000000',
    line: '#d4d4d4', beamLight: '#f5f5f5', beamMid: '#a3a3a3', beamDeep: '#525252',
    tint: '#737373', highlightSoft: '#fafafa', highlightCore: '#ffffff', nodeCore: '#ffffff',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#080808', trayBeamLight: '#f5f5f5', trayBeamDeep: '#a3a3a3',
},
  forest: {
    tileTop: '#0a1810', tileMid: '#060f0a', tileBottom: '#030805',
    line: '#7fe0b0', beamLight: '#bbf7d0', beamMid: '#34d399', beamDeep: '#047857',
    tint: '#2dd4bf', highlightSoft: '#e8fff4', highlightCore: '#f4fffa', nodeCore: '#f6fffb',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#060f0a', trayBeamLight: '#bbf7d0', trayBeamDeep: '#34d399',
},
  ember: {
    tileTop: '#1a1008', tileMid: '#120a05', tileBottom: '#0a0603',
    line: '#ffc37a', beamLight: '#fde68a', beamMid: '#f59e0b', beamDeep: '#b45309',
    tint: '#fb923c', highlightSoft: '#fff4e0', highlightCore: '#fffaf0', nodeCore: '#fffcf5',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#120a05', trayBeamLight: '#fde68a', trayBeamDeep: '#f59e0b',
},
  plum: {
    tileTop: '#150b22', tileMid: '#0d0716', tileBottom: '#07040d',
    line: '#c4a7ff', beamLight: '#ddd6fe', beamMid: '#a78bfa', beamDeep: '#6d28d9',
    tint: '#c084fc', highlightSoft: '#f3ecff', highlightCore: '#faf6ff', nodeCore: '#fcf9ff',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#0d0716', trayBeamLight: '#ddd6fe', trayBeamDeep: '#a78bfa',
},
  /* Light surfaces invert the roles: the beam becomes a saturated hue on a
     bright tile, and the highlights/shadows that were white-on-black become
     deep-on-light so the mark keeps its contrast. */
  light: {
    tileTop: '#ffffff', tileMid: '#f7f9fc', tileBottom: '#eef2f7',
    line: '#94b8d0', beamLight: '#0e7490', beamMid: '#0891b2', beamDeep: '#155e75',
    tint: '#60a5fa', highlightSoft: '#0891b2', highlightCore: '#67e8f9', nodeCore: '#ffffff',
    spark: '#0f172a', shadow: '#7c8ba1',
      trayTile: '#f7f9fc', trayBeamLight: '#0e7490', trayBeamDeep: '#0891b2',
},
  paper: {
    tileTop: '#fffdf8', tileMid: '#f8f4ea', tileBottom: '#f1ebdd',
    line: '#c9b892', beamLight: '#92400e', beamMid: '#b45309', beamDeep: '#78350f',
    tint: '#f59e0b', highlightSoft: '#92400e', highlightCore: '#fbbf24', nodeCore: '#fffdf8',
    spark: '#78350f', shadow: '#a8a29e',
      trayTile: '#f8f4ea', trayBeamLight: '#92400e', trayBeamDeep: '#b45309',
},
  frost: {
    tileTop: '#ffffff', tileMid: '#f2f7fb', tileBottom: '#e8eef5',
    line: '#9ec3dd', beamLight: '#0369a1', beamMid: '#0284c7', beamDeep: '#075985',
    tint: '#7dd3fc', highlightSoft: '#0369a1', highlightCore: '#7dd3fc', nodeCore: '#ffffff',
    spark: '#0c4a6e', shadow: '#8fa8bd',
    trayTile: '#f2f7fb', trayBeamLight: '#0369a1', trayBeamDeep: '#0284c7'
  },
  // The six photo themes take their palette from the photograph they paint:
  // the tile is the photo's darkest corner, the beam its brightest hue.
  skyline: {
    tileTop: '#0d1422', tileMid: '#080d18', tileBottom: '#05080f',
    line: '#8fc7ff', beamLight: '#dbeafe', beamMid: '#60a5fa', beamDeep: '#1d4ed8',
    tint: '#f59e0b', highlightSoft: '#eaf3ff', highlightCore: '#f6faff', nodeCore: '#ffffff',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#080d18', trayBeamLight: '#dbeafe', trayBeamDeep: '#60a5fa',
},
  aurora: {
    tileTop: '#08160f', tileMid: '#05100b', tileBottom: '#030a07',
    line: '#6ee7b7', beamLight: '#a7f3d0', beamMid: '#34d399', beamDeep: '#047857',
    tint: '#8b5cf6', highlightSoft: '#e7fbf1', highlightCore: '#f2fef8', nodeCore: '#ffffff',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#05100b', trayBeamLight: '#a7f3d0', trayBeamDeep: '#34d399',
},
  damavand: {
    tileTop: '#0e1626', tileMid: '#090f1b', tileBottom: '#050912',
    line: '#a5c8f2', beamLight: '#e0f2fe', beamMid: '#7dd3fc', beamDeep: '#0369a1',
    tint: '#f472b6', highlightSoft: '#eaf2fc', highlightCore: '#f5f9ff', nodeCore: '#ffffff',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#090f1b', trayBeamLight: '#e0f2fe', trayBeamDeep: '#7dd3fc',
},
  dune: {
    tileTop: '#191108', tileMid: '#120b05', tileBottom: '#0b0703',
    line: '#fbd07a', beamLight: '#fef3c7', beamMid: '#fbbf24', beamDeep: '#b45309',
    tint: '#f97316', highlightSoft: '#fdf4e3', highlightCore: '#fffaef', nodeCore: '#ffffff',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#120b05', trayBeamLight: '#fef3c7', trayBeamDeep: '#fbbf24',
},
  caspian: {
    tileTop: '#0a141c', tileMid: '#060e14', tileBottom: '#04090d',
    line: '#c3d3e2', beamLight: '#e2e8f0', beamMid: '#94a3b8', beamDeep: '#475569',
    tint: '#38bdf8', highlightSoft: '#eef4f9', highlightCore: '#f8fbfd', nodeCore: '#ffffff',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#060e14', trayBeamLight: '#e2e8f0', trayBeamDeep: '#94a3b8',
},
  hyrcanian: {
    tileTop: '#0c150d', tileMid: '#080f09', tileBottom: '#050a06',
    line: '#86efac', beamLight: '#dcfce7', beamMid: '#4ade80', beamDeep: '#166534',
    tint: '#a3e635', highlightSoft: '#eafbef', highlightCore: '#f4fef6', nodeCore: '#ffffff',
    spark: '#ffffff', shadow: '#000000',
      trayTile: '#080f09', trayBeamLight: '#dcfce7', trayBeamDeep: '#4ade80',
}
}

/** Source colour → palette role, for both SVG masters. */
const ROLES = {
  '#0c1018': 'tileTop',
  '#07090d': 'tileMid',
  '#04050a': 'tileBottom',
  '#0a0d13': 'trayTile',
  '#8df1fb': 'trayBeamLight',
  '#0fa8c9': 'trayBeamDeep',
  '#7deaf7': 'line',
  '#a5f3fc': 'beamLight',
  '#22d3ee': 'beamMid',
  '#0891b2': 'beamDeep',
  '#9b8cfb': 'tint',
  '#eafcff': 'highlightSoft',
  '#f4feff': 'highlightCore',
  '#f2feff': 'nodeCore',
  '#ffffff': 'spark',
  '#000000': 'shadow'
}

function recolour(svg, palette) {
  return svg.replace(/#[0-9a-fA-F]{6}/g, (hex) => {
    const role = ROLES[hex.toLowerCase()]
    return role ? palette[role] : hex
  })
}

async function main() {
  mkdirSync(outDir, { recursive: true })
  const appSvg = await import('node:fs').then((fs) => fs.readFileSync(join(build, 'icon-source.svg'), 'utf8'))
  const traySvg = await import('node:fs').then((fs) => fs.readFileSync(join(build, 'tray-source.svg'), 'utf8'))
  const work = mkdtempSync(join(tmpdir(), 'naxlo-theme-icons-'))

  const render = async (svg, size, file, tag) => {
    const tmp = join(work, `${tag}-${size}.svg`)
    writeFileSync(tmp, svg)
    await sharp(tmp, { density: 384 }).resize(size, size, { fit: 'inside' }).png().toFile(file)
  }

  for (const [id, palette] of Object.entries(PALETTES)) {
    await render(recolour(appSvg, palette), 256, join(outDir, `${id}.png`), id)
    await render(recolour(traySvg, palette), 32, join(outDir, `${id}-tray.png`), id)
    await render(recolour(traySvg, palette), 64, join(outDir, `${id}-tray@2x.png`), id)
    console.log(`rendered ${id}`)
  }
  console.log(`${Object.keys(PALETTES).length} themed icon sets in build/themes`)
}

await main()
