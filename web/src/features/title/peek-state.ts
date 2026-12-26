import { createSignal } from 'solid-js'
import type { Media } from '~/api/types'

export type Peeked = {
  media: Media
  id: number
  title: string
  imageUrl?: string | null
  tint?: string | null
  releasedOn?: string | null
  seasonNumber?: number | null
}

/** The title that is open over the page, wherever it was opened from. */
const [peeked, setPeeked] = createSignal<Peeked | null>(null)
/**
 * The same until it has closed all the way, and its cover is back on the page.
 * The dialog says so while it is being removed, which counts as owned.
 */
const [away, setAway] = createSignal<Peeked | null>(null, { ownedWrite: true })
export { peeked }

export const isAway = (title: Pick<Peeked, 'media' | 'id'>) =>
  away()?.id === title.id && away()?.media === title.media

/** The cover it was opened from, and the dialog that unfolds from it. */
let origin: HTMLElement | null = null
let spread: { dialog: HTMLElement; cover: HTMLElement } | null = null

/** The invented titles of the settings previews have nothing to show. */
export function openPeek(title: Peeked, cover: HTMLElement | null = null) {
  if (title.id <= 0) return
  origin = cover
  setPeeked(title)
  setAway(title)
}

export function closePeek() {
  aim()
  setPeeked(null)
}

/** The dialog or panel is gone. */
export function peekClosed() {
  spread = null
  if (origin) origin.style.visibility = ''
  origin = null
  setAway(null)
}

/** Registers the dialog once it stands where it will be. */
export function unfold(dialog: HTMLElement, cover: HTMLElement) {
  spread = { dialog, cover }
  aim()
}

/**
 * Tells the dialog where the cover is on the page, so that it starts and ends
 * there. A cover that is gone or has another shape is only the direction it
 * comes from.
 */
function aim() {
  // In a window that got smaller, the dialog has become a panel without it.
  if (!spread?.cover.offsetParent) return
  const { dialog, cover } = spread
  const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = dialog
  const place = origin?.isConnected ? origin.getBoundingClientRect() : null
  const same = place !== null && place.width > 0 && Math.abs(place.height / place.width - 1.5) < 0.12
  const scale = same ? place.width / cover.offsetWidth : 0.95
  // Where the cover stands in the dialog, which no movement changes.
  let left = 0
  let top = 0
  for (let part = cover; part !== dialog; part = part.offsetParent as HTMLElement) {
    left += part.offsetLeft
    top += part.offsetTop
  }
  let x = (offsetWidth * (1 - scale)) / 2
  let y = (offsetHeight * (1 - scale)) / 2
  if (same) {
    x = place.left - offsetLeft - left * scale
    y = place.top - offsetTop - top * scale
  } else if (place?.width) {
    x += (place.left + place.width / 2 - offsetLeft - offsetWidth / 2) * 0.12
    y += (place.top + place.height / 2 - offsetTop - offsetHeight / 2) * 0.12
  }
  const radius = same ? parseFloat(getComputedStyle(origin!).borderTopLeftRadius) || 0 : 28
  const right = offsetWidth - left - cover.offsetWidth
  const bottom = offsetHeight - top - cover.offsetHeight
  const from = {
    '--from-x': `${x}px`,
    '--from-y': `${y}px`,
    '--from-scale': String(scale),
    '--from-radius': `${radius / scale}px`,
    '--from-opacity': same ? '1' : '0',
    '--fold': same ? `${top}px ${right}px ${bottom}px ${left}px` : '0px',
  }
  for (const [name, value] of Object.entries(from)) dialog.style.setProperty(name, value)
  // While the cover is in the dialog, it is not on the page.
  if (origin) origin.style.visibility = same ? 'hidden' : ''
}
