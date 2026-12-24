const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Lets the mouse drag a scroll area sideways, with a little momentum, and
 * turns the wheel sideways too. Touch already scrolls by itself.
 * Returns a function that undoes it.
 */
export function dragScroll(area: HTMLElement) {
  let from: { id: number; x: number; at: number; moved: boolean } | null = null
  let speed = 0
  let frame = 0

  const stop = () => cancelAnimationFrame(frame)
  const glide = () => {
    let last = performance.now()
    const next = (now: number) => {
      const elapsed = Math.min(32, now - last)
      last = now
      const before = area.scrollLeft
      area.scrollLeft -= speed * elapsed
      speed *= 0.94 ** (elapsed / 16)
      if (Math.abs(speed) > 0.02 && area.scrollLeft !== before) frame = requestAnimationFrame(next)
    }
    frame = requestAnimationFrame(next)
  }

  const down = (event: PointerEvent) => {
    stop()
    if (event.pointerType !== 'mouse' || event.button !== 0) return
    from = { id: event.pointerId, x: event.clientX, at: performance.now(), moved: false }
    speed = 0
  }
  const move = (event: PointerEvent) => {
    if (from?.id !== event.pointerId) return
    const distance = event.clientX - from.x
    // A press that hardly moves is a click on a title.
    if (!from.moved && Math.abs(distance) < 5) return
    if (!from.moved) {
      area.setPointerCapture(event.pointerId)
      area.dataset.dragging = ''
    }
    const now = performance.now()
    speed = distance / Math.max(1, now - from.at)
    area.scrollLeft -= distance
    from = { ...from, x: event.clientX, at: now, moved: true }
  }
  const up = (event: PointerEvent) => {
    if (from?.id !== event.pointerId) return
    const dragged = from.moved
    const resting = performance.now() - from.at > 80
    from = null
    delete area.dataset.dragging
    if (dragged && !resting && !still()) glide()
  }
  const wheel = (event: WheelEvent) => {
    if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    const before = area.scrollLeft
    area.scrollLeft += event.deltaY
    // At either end the page scrolls on as usual.
    if (area.scrollLeft !== before) {
      event.preventDefault()
      stop()
    }
  }

  area.addEventListener('pointerdown', down)
  area.addEventListener('pointermove', move)
  area.addEventListener('pointerup', up)
  area.addEventListener('pointercancel', up)
  area.addEventListener('wheel', wheel, { passive: false })
  return () => {
    stop()
    area.removeEventListener('pointerdown', down)
    area.removeEventListener('pointermove', move)
    area.removeEventListener('pointerup', up)
    area.removeEventListener('pointercancel', up)
    area.removeEventListener('wheel', wheel)
  }
}
