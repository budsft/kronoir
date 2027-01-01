import type { LandingLook } from '~/api/types'

/** How long a title stays pointed out, which is as long as the slowest way takes. */
export const LANDING_TIME = 2600

const wantsStillness = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Brings a title to the middle of the window. However far away it is, only the
 * last part of the way is seen, so that it always takes as long. Resolves once
 * the page stands still, also if somebody scrolls in between.
 */
export async function travelTo(card: Element) {
  const box = card.getBoundingClientRect()
  const end = document.documentElement.scrollHeight - innerHeight
  const goal = Math.max(0, Math.min(end, scrollY + box.top + box.height / 2 - innerHeight / 2))
  const way = goal - scrollY
  const seen = Math.min(Math.abs(way), innerHeight * 1.1)
  if (wantsStillness() || seen < 4) {
    scrollTo({ top: goal, behavior: 'instant' })
    return
  }
  scrollTo({ top: goal - Math.sign(way) * seen, behavior: 'instant' })
  await new Promise(requestAnimationFrame)
  const arrived = new Promise<void>((resolve) => {
    addEventListener('scrollend', () => resolve(), { once: true })
    // Not every browser says when it is there.
    setTimeout(resolve, 1400)
  })
  scrollTo({ top: goal, behavior: 'smooth' })
  await arrived
}

const nothing = () => {}

/**
 * What a landing does beyond the cover itself. `card` has the cover as its first
 * element. The returned function takes it all back.
 */
export function landAround(card: HTMLElement, look: LandingLook): () => void {
  if (wantsStillness()) return nothing
  if (look === 'wave') return makeWay(card)
  if (look === 'date') return drawFromDate(card)
  return nothing
}

const middleOf = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect()
  return { x: x + width / 2, y: y + height / 2 }
}

/** How far the nearest titles are pushed, and how far the push reaches, in pixels. */
const PUSH = 20
const REACH = 1100

/** The others give way and swing back, as if something had dropped into water. */
function makeWay(card: HTMLElement) {
  const centre = middleOf(card)
  const moving: Animation[] = []
  for (const other of document.querySelectorAll<HTMLElement>('[data-title]')) {
    if (other === card) continue
    const at = middleOf(other)
    const [dx, dy] = [at.x - centre.x, at.y - centre.y]
    const distance = Math.hypot(dx, dy)
    if (distance === 0 || distance > REACH) continue
    const push = PUSH * Math.exp(-distance / 420)
    const moved = (by: number) => `${(dx / distance) * by}px ${(dy / distance) * by}px`
    moving.push(
      other.animate(
        [
          { translate: '0 0', easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
          { translate: moved(push), offset: 0.3, easing: 'ease-in-out' },
          { translate: moved(-push * 0.3), offset: 0.65, easing: 'ease-in-out' },
          { translate: '0 0' },
        ],
        // The further away, the later it gets there.
        { duration: 950, delay: 110 + distance * 0.42 },
      ),
    )
  }
  return () => moving.forEach((animation) => animation.cancel())
}

/** A line goes from the day to the cover, and from there around it on both sides. */
function drawFromDate(card: HTMLElement) {
  const day = card.closest('[data-day]')?.querySelector<HTMLElement>('header p')
  const cover = card.firstElementChild
  if (!day || !cover) return nothing
  // The number itself, because its line goes on to the right.
  const number = document.createRange()
  number.selectNodeContents(day)
  const date = number.getBoundingClientRect()
  const { left, right, top, bottom } = cover.getBoundingClientRect()
  const r = parseFloat(getComputedStyle(cover).borderTopLeftRadius) || 0
  const across = (top + bottom) / 2
  const along = (left + right) / 2
  const between = (least: number, value: number, most: number) => Math.max(least, Math.min(most, value))
  let paths: string[]
  if (left > date.right) {
    const [x, y] = [date.right + 10, date.top + date.height / 2]
    const at = between(top + r, y, bottom - r)
    const bend = (x + left) / 2
    paths = [
      `M${x},${y} C${bend},${y} ${bend},${at} ${left},${at}`,
      `M${left},${at} V${top + r} Q${left},${top} ${left + r},${top} H${right - r} Q${right},${top} ${right},${top + r} V${across}`,
      `M${left},${at} V${bottom - r} Q${left},${bottom} ${left + r},${bottom} H${right - r} Q${right},${bottom} ${right},${bottom - r} V${across}`,
    ]
  } else {
    // On a phone the day is above its titles.
    const [x, y] = [date.left + date.width / 2, date.bottom + 4]
    const at = between(left + r, x, right - r)
    const bend = (y + top) / 2
    paths = [
      `M${x},${y} C${x},${bend} ${at},${bend} ${at},${top}`,
      `M${at},${top} H${left + r} Q${left},${top} ${left},${top + r} V${bottom - r} Q${left},${bottom} ${left + r},${bottom} H${along}`,
      `M${at},${top} H${right - r} Q${right},${top} ${right},${top + r} V${bottom - r} Q${right},${bottom} ${right - r},${bottom} H${along}`,
    ]
  }
  const drawing = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  drawing.setAttribute('class', 'landing-line')
  drawing.setAttribute('aria-hidden', 'true')
  // It belongs to the page, and scrolls with it.
  Object.assign(drawing.style, { left: `${scrollX}px`, top: `${scrollY}px` })
  for (const d of paths) {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    line.setAttribute('d', d)
    line.setAttribute('pathLength', '1')
    drawing.append(line)
  }
  document.body.append(drawing)
  day.classList.add('landing-day')
  const undo = () => {
    drawing.remove()
    day.classList.remove('landing-day')
    removeEventListener('resize', undo)
  }
  // Everything else would move away from under it.
  addEventListener('resize', undo)
  return undo
}
