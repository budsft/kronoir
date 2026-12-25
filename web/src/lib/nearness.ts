import { createSignal, onSettled } from 'solid-js'

/**
 * Whether the mouse is near a place in the window, for tools that keep out of
 * sight until then. Touch has no such thing; there they are always shown.
 */
export function createNearness(isNear: (x: number, y: number) => boolean) {
  const [near, setNear] = createSignal(false)
  onSettled(() => {
    let leaving: ReturnType<typeof setTimeout> | undefined
    const update = (next: boolean) => {
      if (next) {
        clearTimeout(leaving)
        leaving = undefined
        setNear(true)
      } else if (near() && leaving === undefined) {
        // A moment to come back, so that nothing flickers along the border.
        leaving = setTimeout(() => {
          leaving = undefined
          setNear(false)
        }, 500)
      }
    }
    const move = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') update(isNear(event.clientX, event.clientY))
    }
    const leave = () => update(false)
    addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      clearTimeout(leaving)
      removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  })
  return near
}
