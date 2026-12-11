/**
 * Per-theme illustrations for the appearance picker.
 *
 * The colour swatches already show what a theme *is*; these show what it
 * feels like, so ten palettes can be told apart at a glance. The art is cut
 * from the masters in `build/themes/art/` by `scripts/make-theme-art.mjs`.
 */
import type { ThemeId } from '@shared/bridge'

import dark from '../assets/themes/dark.webp'
import midnight from '../assets/themes/midnight.webp'
import graphite from '../assets/themes/graphite.webp'
import noir from '../assets/themes/noir.webp'
import forest from '../assets/themes/forest.webp'
import ember from '../assets/themes/ember.webp'
import plum from '../assets/themes/plum.webp'
import light from '../assets/themes/light.webp'
import paper from '../assets/themes/paper.webp'
import frost from '../assets/themes/frost.webp'

export const THEME_ART: Record<ThemeId, string> = {
  dark,
  midnight,
  graphite,
  noir,
  forest,
  ember,
  plum,
  light,
  paper,
  frost
}
