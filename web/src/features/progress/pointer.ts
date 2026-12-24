/**
 * Tells an element's styles where the mouse is over an area: `--x` and `--y`
 * run from -1 to 1. Touch has no hovering pointer to follow.
 */
export function followPointer(event: PointerEvent, area: DOMRect, target: HTMLElement) {
  if (event.pointerType !== 'mouse') return
  lean(
    target,
    ((event.clientX - area.left) / area.width) * 2 - 1,
    ((event.clientY - area.top) / area.height) * 2 - 1,
  )
}

export function lean(target: HTMLElement, x: number, y: number) {
  const clamp = (value: number) => String(Math.max(-1, Math.min(1, value)))
  target.style.setProperty('--x', clamp(x))
  target.style.setProperty('--y', clamp(y))
}

export function straighten(target: HTMLElement) {
  target.style.removeProperty('--x')
  target.style.removeProperty('--y')
}
