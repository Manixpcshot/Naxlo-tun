/**
 * Photo-theme wallpapers.
 *
 * The six photo themes are the only themes whose background is a real
 * photograph: the app draws it behind the aurora and the glass surfaces keep
 * their translucency on top of it. These files ARE the themes — the picker
 * card, the window background and (through `make-theme-art.mjs`) the Android
 * tile are all cut from the same renders, so what the card promises is what
 * the window shows.
 *
 * Cut from the generated sources in `assets-src/wallpapers/` by
 * `scripts/make-wallpapers.mjs`; committed because CI never regenerates them.
 */
import skyline from '../assets/wallpapers/skyline.webp'
import aurora from '../assets/wallpapers/aurora.webp'
import damavand from '../assets/wallpapers/damavand.webp'
import dune from '../assets/wallpapers/dune.webp'
import caspian from '../assets/wallpapers/caspian.webp'
import hyrcanian from '../assets/wallpapers/hyrcanian.webp'

/** Keyed by theme id; only the photo family has an entry. */
export const WALLPAPERS: Readonly<Record<string, string>> = {
  skyline,
  aurora,
  damavand,
  dune,
  caspian,
  hyrcanian
}

/** The bundled photograph for a theme, or `undefined` for a flat palette. */
export function wallpaperFor(themeId: string): string | undefined {
  return WALLPAPERS[themeId]
}
