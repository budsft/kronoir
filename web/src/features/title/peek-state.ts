import { createSignal } from 'solid-js'
import type { Media } from '~/api/types'

export type Peeked = {
  media: Media
  id: number
  title: string
  releasedOn?: string | null
  seasonNumber?: number | null
}

/** The title shown in the side panel, wherever it was opened from. */
const [peeked, setPeeked] = createSignal<Peeked | null>(null)

export { peeked }
/** The invented titles of the settings previews have nothing to show. */
export const openPeek = (title: Peeked) => void (title.id > 0 && setPeeked(title))
export const closePeek = () => void setPeeked(null)
