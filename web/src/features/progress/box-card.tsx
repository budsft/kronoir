import { createEffect, createSignal, createUniqueId, onCleanup, Show, untrack } from 'solid-js'
import type { BoxSettings, ProgressItem } from '~/api/types'
import { Cover } from '~/components/cover'
import { OnAir, OnAirBadge } from '~/components/on-air'
import { isAway, openPeek } from '~/features/title/peek-state'
import { now } from '~/lib/clock'
import { settings } from '~/lib/session'
import { PlaytimeLens, TimelineLink } from './cards'
import { progressLabel } from './labels'
import { Cobweb, Cracks, Gleam, Outcome } from './outcome'
import { followPointer, lean, straighten } from './pointer'

type ButtonEvent = PointerEvent & { currentTarget: HTMLButtonElement }

/** How far a box has to be pulled before it opens by itself. */
const OPENS_AT = 0.9

const wantsStillness = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const attribute = (value: boolean) => (value ? 'true' : 'false')

/**
 * A cardboard box with the title on its label. Opening it brings out the disc
 * case; pressing the case opens the title.
 */
export function BoxCard(props: { item: ProgressItem; look: BoxSettings }) {
  let box!: HTMLElement
  let opener!: HTMLButtonElement
  let caseButton!: HTMLButtonElement
  let rise!: HTMLDivElement
  const caseId = createUniqueId()
  const label = () =>
    progressLabel(props.item, settings().shelves[props.item.media].progress.boxDates[props.item.group], now())
  const [open, setOpen] = createSignal(false)
  const [pointed, setPointed] = createSignal(false)
  const [focused, setFocused] = createSignal(false)
  const [returning, setReturning] = createSignal(false)
  const [pulling, setPulling] = createSignal(false)
  const [turning, setTurning] = createSignal(false)
  const [byHand, setByHand] = createSignal(false)
  /** A look inside, before the box is opened. */
  const ajar = () => props.look.opening === 'hover' && !open() && !returning() && (pointed() || focused())
  const rising = () =>
    rise.getAnimations().some((animation) => (animation as CSSAnimation).animationName === 'case-rises')

  // The case takes over from wherever the look inside has brought it.
  let ajarSince: number | undefined
  createEffect(ajar, (next) => {
    ajarSince = next ? performance.now() : undefined
  })

  const reveal = (hand = false) => {
    clearTimeout(leaving)
    placeCase()
    const delay = parseFloat(getComputedStyle(box).getPropertyValue('--rise-delay')) || 0
    const waited = ajarSince === undefined ? 0 : performance.now() - ajarSince
    box.style.setProperty('--rises-from', getComputedStyle(rise).transform)
    box.style.setProperty('--rises-after', `${hand ? 140 : Math.max(56, delay - waited)}ms`)
    setReturning(false)
    setByHand(hand)
    setOpen(true)
  }

  const putAway = () => {
    if (isAway(props.item)) return
    clearTimeout(leaving)
    endPull()
    endTurn()
    // The pointer has to move before it opens the box again.
    resting = pointer
    if (open()) {
      box.style.setProperty('--returns-from', getComputedStyle(rise).transform)
      if (rise.contains(document.activeElement)) opener.focus({ preventScroll: true })
      setReturning(!wantsStillness())
    }
    setOpen(false)
    setPointed(false)
    setFocused(false)
  }

  // Looking elsewhere puts the box away, and so does coming back from the
  // title it opened.
  createEffect(open, (isOpen) => {
    if (!isOpen) return
    const outside = (event: PointerEvent) => {
      if (!box.contains(event.target as Node)) putAway()
    }
    const measure = new ResizeObserver(placeCase)
    measure.observe(box)
    document.addEventListener('pointerdown', outside)
    return () => {
      measure.disconnect()
      document.removeEventListener('pointerdown', outside)
    }
  })
  createEffect(
    () => isAway(props.item),
    (away, before) => {
      if (before && !away) untrack(putAway)
    },
  )

  // Pointing ----------------------------------------------------------------

  let pointer = ''
  let resting = ''
  let leaving: ReturnType<typeof setTimeout> | undefined
  const point = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return
    clearTimeout(leaving)
    pointer = `${event.clientX} ${event.clientY}`
    if (pointer === resting) return
    resting = ''
    setPointed(true)
  }
  const leave = () => {
    clearTimeout(leaving)
    leaving = setTimeout(() => setPointed(false), 100)
  }
  onCleanup(() => clearTimeout(leaving))

  // Pulling the box out by hand ----------------------------------------------

  let pull: { id: number; x: number; y: number; dx: number; dy: number; length: number } | undefined
  let pulled = false
  const setPull = (progress: number) => box.style.setProperty('--pull', String(progress))
  const endPull = () => {
    pull = undefined
    setPulling(false)
  }
  const startPull = (event: ButtonEvent) => {
    pulled = false
    if (props.look.opening !== 'drag' || open() || returning() || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pulled = true
    // Where the front goes on the screen depends on the camera, so both ends of
    // its way are measured before anything is painted.
    box.dataset.pulling = 'true'
    const front = box.querySelector('.box-front')!
    const centre = (progress: number) => {
      setPull(progress)
      const area = front.getBoundingClientRect()
      return { x: area.x + area.width / 2, y: area.y + area.height / 2 }
    }
    const [out, rest] = [centre(1), centre(0)]
    const length = Math.hypot(out.x - rest.x, out.y - rest.y)
    pull = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      dx: length ? (out.x - rest.x) / length : 0,
      dy: length ? (out.y - rest.y) / length : 1,
      length: Math.max(48, length),
    }
    setPulling(true)
  }
  const movePull = (event: PointerEvent) => {
    if (pull?.id !== event.pointerId || open()) return
    const distance = (event.clientX - pull.x) * pull.dx + (event.clientY - pull.y) * pull.dy
    const progress = Math.max(0, Math.min(1, distance / pull.length))
    setPull(progress)
    if (progress >= OPENS_AT) {
      reveal(true)
      endPull()
    }
  }

  // Turning the case ---------------------------------------------------------

  let turn: { id: number; x: number; y: number; width: number; height: number } | undefined
  let turned = false
  let area: DOMRect | undefined
  const startTurn = (event: ButtonEvent) => {
    turned = false
    if (!props.look.draggable || event.button !== 0 || rising()) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const { width, height } = box.getBoundingClientRect()
    turn = { id: event.pointerId, x: event.clientX, y: event.clientY, width, height }
    setTurning(true)
  }
  const moveTurn = (event: ButtonEvent) => {
    if (wantsStillness()) return
    if (turn?.id === event.pointerId) {
      const [x, y] = [event.clientX - turn.x, event.clientY - turn.y]
      if (Math.hypot(x, y) >= 6) turned = true
      lean(box, (x / turn.width) * 2, (y / turn.height) * 2)
    } else if (!props.look.draggable && !rising()) {
      // The case moves under the pointer, so its first place is the measure.
      area ??= event.currentTarget.getBoundingClientRect()
      followPointer(event, area, box)
    }
  }
  const endTurn = () => {
    turn = undefined
    area = undefined
    setTurning(false)
    straighten(box)
  }

  /**
   * Finds the place in the scene where the case is right in front of its box,
   * for either camera. A hidden copy in the final pose is measured, so that
   * nothing that is moving is disturbed.
   */
  const placeCase = () => {
    const front = box.querySelector<HTMLElement>('.box-front')!
    const style = getComputedStyle(box)
    const number = (name: string) => parseFloat(style.getPropertyValue(name)) || 0
    const sine = (degrees: number) => Math.sin((degrees * Math.PI) / 180)
    // Far enough in front that its corners stay clear of the box at every turn.
    const reach = rise.offsetHeight * sine(25) + rise.offsetWidth * sine(24) + number('--case-depth')
    box.style.setProperty('--clear', `${(reach / 2) * number('--case-scale') + 8}px`)
    box.style.setProperty('--middle', `${front.offsetHeight / 2}px`)

    const copy = box.cloneNode(true) as HTMLElement
    copy.inert = true
    copy.setAttribute('aria-hidden', 'true')
    Object.assign(copy.style, {
      position: 'absolute',
      left: `${box.offsetLeft}px`,
      top: `${box.offsetTop}px`,
      width: style.width,
      height: style.height,
      margin: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
    })
    straighten(copy)
    const correct = (x: number, y: number) => {
      copy.style.setProperty('--correct-x', `${x}px`)
      copy.style.setProperty('--correct-y', `${y}px`)
    }
    for (const [part, transform] of [
      ['.box-body', 'var(--out)'],
      ['.box-rise', 'var(--case-shown)'],
      ['.box-case', 'rotateX(14deg) rotateY(6deg)'],
    ] as const) {
      const element = copy.querySelector<HTMLElement>(part)!
      Object.assign(element.style, { animation: 'none', transition: 'none', transform })
    }
    for (const image of copy.querySelectorAll('img')) image.remove()
    box.parentElement!.append(copy)
    try {
      const face = copy.querySelector('.case-front')!
      const goal = copy.querySelector('.box-front')!.getBoundingClientRect()
      const centre = () => {
        const { x, y, width, height } = face.getBoundingClientRect()
        return { x: x + width / 2, y: y + height / 2 }
      }
      // How a step in the scene shows on the screen.
      const probe = 16
      correct(0, 0)
      const start = centre()
      correct(probe, 0)
      const alongX = centre()
      correct(0, probe)
      const alongY = centre()
      const xx = (alongX.x - start.x) / probe
      const xy = (alongX.y - start.y) / probe
      const yx = (alongY.x - start.x) / probe
      const yy = (alongY.y - start.y) / probe
      const determinant = xx * yy - xy * yx
      if (Math.abs(determinant) < 0.001) return
      let x = 0
      let y = 0
      // Twice, because perspective bends the way a little.
      for (let pass = 0; pass < 2; pass++) {
        correct(x, y)
        const place = face.getBoundingClientRect()
        const here = centre()
        const margin = 20
        // At the edge of the window all of the case stays in reach.
        const dx = Math.max(
          margin - place.left,
          Math.min(
            document.documentElement.clientWidth - margin - place.right,
            goal.x + goal.width / 2 - here.x,
          ),
        )
        const dy = goal.y + goal.height / 2 - here.y
        x += (dx * yy - dy * yx) / determinant
        y += (xx * dy - xy * dx) / determinant
      }
      box.style.setProperty('--correct-x', `${x}px`)
      box.style.setProperty('--correct-y', `${y}px`)
    } finally {
      copy.remove()
    }
  }

  return (
    <article
      ref={(element) => (box = element)}
      class="box"
      data-opening={props.look.opening}
      data-dropped={props.item.status === 'dropped' ? '' : undefined}
      data-finished={props.item.status === 'finished' ? '' : undefined}
      data-open={attribute(open())}
      data-out={attribute(open() || ajar() || returning() || pulling())}
      data-ajar={attribute(ajar())}
      data-pointed={attribute(pointed())}
      data-returning={attribute(returning())}
      data-pulling={attribute(pulling())}
      data-by-hand={attribute(byHand())}
      data-turning={attribute(turning())}
      data-turnable={attribute(props.look.draggable)}
      onPointerEnter={point}
      onPointerMove={point}
      onPointerLeave={leave}
      onFocusIn={(event) => {
        if (event.target.matches(':focus-visible')) setFocused(true)
      }}
      onFocusOut={(event) => {
        if (!box.contains(event.relatedTarget as Node | null)) putAway()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !(open() || focused())) return
        event.stopPropagation()
        putAway()
      }}
    >
      <span class="box-shadow" aria-hidden="true" />
      <div class="box-body">
        <span class="box-wall box-back" aria-hidden="true" />
        <span class="box-wall box-left" aria-hidden="true" />
        <span class="box-wall box-right" aria-hidden="true">
          <i class="box-star" />
        </span>
        <span class="box-floor" aria-hidden="true" />
        <span class="box-flap box-flap-left" aria-hidden="true">
          <span />
          <Show when={props.item.status === 'finished'}>
            <i class="box-tape" />
          </Show>
        </span>
        <span class="box-flap box-flap-right" aria-hidden="true">
          <span />
          <Show when={props.item.status === 'finished'}>
            <i class="box-tape" />
          </Show>
        </span>
        <div
          ref={(element) => (rise = element)}
          id={caseId}
          class="box-rise"
          inert={!open()}
          onAnimationEnd={(event) => {
            if (event.target === rise && event.animationName === 'case-returns') setReturning(false)
          }}
        >
          <div class="box-case">
            <span class="case-back" aria-hidden="true" />
            <span class="case-spine" aria-hidden="true" />
            <span class="case-edge" aria-hidden="true" />
            <span class="case-top" aria-hidden="true" />
            <span class="case-bottom" aria-hidden="true" />
            <div class="case-front">
              <div class="case-art">
                <Cover
                  src={props.item.imageUrl}
                  title={props.item.title}
                  tint={props.item.tint}
                  class="aspect-auto h-full rounded-none"
                />
                <Show when={props.item.completedAt !== null}>
                  <Show when={props.item.status === 'dropped'} fallback={<Gleam />}>
                    <Cracks item={props.item} height={140} />
                  </Show>
                </Show>
                <OnAirBadge item={props.item} />
                <div class="card-corner">
                  <PlaytimeLens item={props.item} />
                </div>
              </div>
              <span class="case-gloss" aria-hidden="true" />
              <button
                ref={(element) => (caseButton = element)}
                type="button"
                class="case-button"
                aria-label={`Open ${props.item.title}`}
                onPointerDown={startTurn}
                onPointerMove={moveTurn}
                onPointerUp={endTurn}
                onPointerCancel={endTurn}
                onPointerLeave={() => !turn && endTurn()}
                onClick={() => {
                  if (!turned && !rising()) openPeek(props.item, rise)
                  turned = false
                }}
              />
              <span class="case-link">
                <TimelineLink
                  item={props.item}
                  class="pointer-events-auto absolute bottom-2 right-2 bg-primary text-on-primary shadow-float hover:bg-primary hover:text-on-primary hover:brightness-110"
                />
              </span>
            </div>
          </div>
        </div>
        <div class="box-wall box-front">
          <span class="box-seam" aria-hidden="true" />
          <div class="box-label">
            <h3 class="box-title">{props.item.title}</h3>
            <p class="box-date">
              <OnAir item={props.item} class="ml-1 mr-2 size-1.5 align-middle" />
              {label()}
            </p>
            <Show when={props.item.completedAt !== null}>
              <Outcome item={props.item} />
            </Show>
          </div>
          <Show when={props.item.status === 'dropped'}>
            <Cobweb />
          </Show>
        </div>
      </div>
      <button
        ref={(element) => (opener = element)}
        type="button"
        class="box-opener"
        aria-expanded={open() ? 'true' : 'false'}
        aria-controls={caseId}
        aria-label={`${open() ? 'Put away' : 'Take out'} ${props.item.title}`}
        onPointerDown={startPull}
        onPointerMove={movePull}
        onPointerUp={endPull}
        onPointerCancel={endPull}
        onClick={(event) => {
          const byKeyboard = event.detail === 0
          // Letting go after a pull is not a press.
          if (!byKeyboard && pulled) {
            pulled = false
            return
          }
          if (open()) putAway()
          else {
            reveal()
            // The case can take focus once it is no longer inert.
            if (byKeyboard) queueMicrotask(() => caseButton.focus({ preventScroll: true }))
          }
        }}
      />
    </article>
  )
}
