import type { Media } from '~/api/types'
import { settings } from '~/lib/session'

/** A shelf's own Glass3D settings, or the defaults for all shelves. */
export const glassOf = (media: Media) => settings().shelves[media].progress.glass ?? settings().layout.glass

/** A shelf's own TheBox settings, or the defaults for all shelves. */
export const boxesOf = (media: Media) => settings().shelves[media].progress.boxes ?? settings().layout.boxes
