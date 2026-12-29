import type { CoverSize, Media } from '~/api/types'
import { settings } from './session'

/**
 * The least width of a cover at each size, for each way to show one. For
 * Glass3D it is the width of the glass, not of the cover inside. A row takes as
 * many as fit.
 */
const widths = {
  timeline: { s: '7.25rem', m: '9.5rem', l: '12.5rem', xl: '16rem' },
  poster: { s: '9.25rem', m: '12rem', l: '15.5rem', xl: '20rem' },
  compact: { s: '12.5rem', m: '15.5rem', l: '19rem', xl: '24rem' },
  glass: { s: '12rem', m: '14.5rem', l: '18rem', xl: '21.5rem' },
  boxes: { s: '10.5rem', m: '13.5rem', l: '17rem', xl: '22rem' },
} as const satisfies Record<string, Record<CoverSize, string>>

export type CoverKind = keyof typeof widths

/** The width for a shelf's own choice of size, or for the default of all shelves. */
export function coverWidth(kind: CoverKind, media?: Media): string {
  const place = kind === 'timeline' ? 'timeline' : 'progress'
  const own = media ? settings().shelves[media].sizes[place] : 'default'
  return widths[kind][own === 'default' ? settings().layout.sizes[place] : own]
}
