/** How long a card is looked at before it opens, so that crossing a page opens none. */
const PATIENCE = 280

/** What stays free between an opened card and the edge of the window. */
const GAP = 8

/** The part of a cover that is above what a closed card shows, as in `compact.css`. */
const ABOVE = 0.15

const between = (low: number, value: number, high: number) => Math.min(Math.max(value, low), high)

/**
 * Tells a card how far it opens up and down for its whole cover to be seen. The
 * cover keeps its place, unless it would reach over the edge of the window or
 * the row with the tabs: then it moves by as much as is missing.
 */
function makeRoom(card: HTMLElement) {
  const { top, bottom, width, height } = card.getBoundingClientRect()
  const row = document.querySelector('main header')?.getBoundingClientRect().bottom ?? 0
  const cover = width * 1.5
  const roomAbove = Math.max(0, top - Math.max(row, GAP))
  const roomBelow = Math.max(0, window.innerHeight - GAP - bottom)
  const up = Math.min(Math.max(cover * ABOVE, cover - height - roomBelow), roomAbove)
  const down = Math.min(cover - height - up, roomBelow)
  const shift = between(height + up + down - cover, up - cover * ABOVE, 0)
  for (const [name, value] of Object.entries({ '--up': up, '--down': down, '--shift': shift })) {
    card.style.setProperty(name, `${value}px`)
  }
}

/**
 * Opens a card that is looked at for a moment. It waits for the pointer to move:
 * a card that only comes to lie under it, because a title or another card was
 * closed, stays as it is.
 */
export function createOpening(card: () => HTMLElement) {
  let looking = false
  let timer: ReturnType<typeof setTimeout> | undefined
  /** While its title is open a card stays as it is, and the cover returns to it. */
  const away = () => card().hasAttribute('data-away')
  /** The focus of a card at rest does not count, as in `rest` in `peek-state.ts`. */
  const watched = () =>
    card().matches(':hover') || (!card().dataset.resting && card().querySelector(':focus-visible') !== null)
  const close = () => {
    if (!away()) delete card().dataset.open
  }
  const wait = () => {
    looking = true
    timer = setTimeout(() => {
      looking = watched()
      // Without a cover there is nothing more to see.
      if (!looking || away() || !card().querySelector('.compact-art img')) return
      makeRoom(card())
      card().dataset.open = ''
    }, PATIENCE)
  }
  return {
    point(event: PointerEvent) {
      if (looking || event.pointerType !== 'mouse') return
      close()
      wait()
    },
    focus(event: FocusEvent) {
      if (!looking && (event.target as Element).matches(':focus-visible')) wait()
    },
    leave() {
      if (watched()) return
      looking = false
      clearTimeout(timer)
      close()
    },
  }
}
