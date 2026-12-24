import { createSignal } from 'solid-js'
import { localDate } from './dates'

const [now, setNow] = createSignal(Date.now())
const [today, setToday] = createSignal(localDate(Date.now()))

export {
  /** The current time, for phrases such as "3 hours ago". */
  now,
  /** The viewer's calendar date. */
  today,
}

/**
 * Keeps the time going while the page is visible, and catches up when it
 * comes back into view.
 */
export function keepTime(onNewDay: () => void) {
  const tick = () => {
    if (document.visibilityState === 'hidden') return
    const time = Date.now()
    const date = localDate(time)
    setNow(time)
    if (date === today()) return
    setToday(date)
    onNewDay()
  }
  const timer = setInterval(tick, 30_000)
  document.addEventListener('visibilitychange', tick)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', tick)
  }
}
