import { createSignal } from 'solid-js'

/** Whether the pointer asks for the views of a shelf, from the tab or the shelf's name. */
const [pointed, setPointed] = createSignal(false)
export { pointed }

let intent: ReturnType<typeof setTimeout> | undefined

/** A moment's delay either way, so that passing by does nothing and a gap is forgiven. */
export function pointAtViews(event: PointerEvent, at: boolean) {
  if (event.pointerType === 'touch') return
  clearTimeout(intent)
  intent = setTimeout(() => setPointed(at), at ? 60 : 300)
}
