import { createSignal, onCleanup } from 'solid-js'

/** Seconds until a picture that did not load is asked for again. */
const PAUSES = [1.5, 6, 30, 120]

/**
 * A picture from another server, which is asked for again if it does not load.
 * Such a server refuses a few now and then when a timeline asks for hundreds,
 * and a cover would stay empty for as long as the page is open.
 */
export function createPicture(source: () => string | null) {
  // Another picture starts from the beginning.
  const [tries, setTries] = createSignal(() => (source(), 0))
  const [resting, setResting] = createSignal(() => (source(), false))
  let timer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(timer))
  return {
    /** Its address, or `null` while there is nothing to show. */
    shown: () => (resting() ? null : source()),
    failed: () => {
      clearTimeout(timer)
      setResting(true)
      const pause = PAUSES[tries()]
      if (pause === undefined) return
      // Not all of them at the same moment, or they are refused again.
      const wait = pause * (0.75 + Math.random() / 2) * 1000
      timer = setTimeout(() => {
        setTries(tries() + 1)
        setResting(false)
      }, wait)
    },
  }
}
