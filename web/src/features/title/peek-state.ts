import { createSignal } from 'solid-js'
import type { ActivitySummary, Cover, Media, Status } from '~/api/types'

export type Peeked = {
  media: Media
  id: number
  title: string
  imageUrl?: string | null
  tint?: string | null
  releasedOn?: string | null
  seasonNumber?: number | null
  /** As they were when it was opened, because a dialog keeps its look while it is open. */
  status?: Status
  activity?: ActivitySummary | null
}

const PLAYED: readonly (Status | undefined)[] = ['watching', 'finished', 'dropped']

/**
 * Whether it is a game in progress or a completed one, and something is known
 * about how it was played. That is what matters most about it then.
 */
export function isPlayed(title: Pick<Peeked, 'status' | 'activity'> | undefined) {
  const activity = PLAYED.includes(title?.status) ? title?.activity : null
  return !!activity && (activity.playtimeSeconds > 0 || activity.unlocked > 0)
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
/** What the cover is seen through, if the page shows only a part of it. */
let view: HTMLElement | null = null
let spread: { dialog: HTMLElement; cover: HTMLElement } | null = null
/** The card around that cover, which stays lit until the cover is back. */
let card: { element: HTMLElement; byKeyboard: boolean } | null = null

/** The invented titles of the settings previews have nothing to show. */
export function openPeek(title: Peeked, cover: HTMLElement | null = null, through = cover) {
  if (title.id <= 0) return
  putBack()
  origin = cover
  view = through
  const element = cover?.closest<HTMLElement>('.group')
  card = element ? { element, byKeyboard: element.querySelector(':focus-visible') !== null } : null
  element?.setAttribute('data-away', '')
  setPeeked(title)
  setAway(title)
}

export function closePeek() {
  aim()
  setPeeked(null)
}

/** The open game has another cover now. */
export const changeCover = (game: number, { imageUrl, tint }: Cover) =>
  setPeeked((title) => (title?.media === 'game' && title.id === game ? { ...title, imageUrl, tint } : title))

/** The dialog or panel is gone. */
export function peekClosed() {
  spread = null
  putBack()
  setAway(null)
}

/** The cover is on the page again, and its card settles. */
function putBack() {
  if (origin) origin.style.visibility = ''
  origin = null
  view = null
  if (!card) return
  card.element.removeAttribute('data-away')
  // With the keyboard, the light shows where the focus is.
  if (!card.byKeyboard) rest(card.element)
  card = null
}

/**
 * Lets a card go back to normal while the pointer may still be over it, and
 * although the focus returns to it. Moving the pointer lights it up again, and
 * the next key shows the focus.
 */
function rest(element: HTMLElement) {
  element.dataset.resting = 'all'
  const waking = new AbortController()
  const { signal } = waking
  const wake = () => {
    delete element.dataset.resting
    waking.abort()
  }
  element.addEventListener('pointermove', () => (element.dataset.resting = 'focus'), { signal, once: true })
  element.addEventListener('focusout', wake, { signal })
  document.addEventListener('keydown', wake, { signal })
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
  const radius = same ? parseFloat(getComputedStyle(view!).borderTopLeftRadius) || 0 : 28
  const right = offsetWidth - left - cover.offsetWidth
  const bottom = offsetHeight - top - cover.offsetHeight
  const seen = same ? view!.getBoundingClientRect() : null
  /** The edge of the cover, or of the part of it that is seen. */
  const fold = (edge: number, hidden: number) => `${edge + Math.max(0, hidden) / scale}px`
  const from = {
    '--from-x': `${x}px`,
    '--from-y': `${y}px`,
    '--from-scale': String(scale),
    '--from-radius': `${radius / scale}px`,
    '--from-opacity': same ? '1' : '0',
    '--fold':
      place && seen
        ? [
            fold(top, seen.top - place.top),
            fold(right, place.right - seen.right),
            fold(bottom, place.bottom - seen.bottom),
            fold(left, seen.left - place.left),
          ].join(' ')
        : '0px',
  }
  for (const [name, value] of Object.entries(from)) dialog.style.setProperty(name, value)
  // While the cover is in the dialog, it is not on the page.
  if (origin) origin.style.visibility = same ? 'hidden' : ''
}
