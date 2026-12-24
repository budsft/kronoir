import { createEffect, createSignal, createUniqueId, onCleanup, Show } from 'solid-js'
import type { BoxSettings, ProgressItem } from '~/api/types'
import { Cover } from '~/components/cover'
import { StatusMark } from '~/components/status-mark'
import { openPeek, peeked } from '~/features/title/peek-state'
import { now } from '~/lib/clock'
import { settings } from '~/lib/session'
import { OnAir, TimelineLink } from './cards'
import { playtime, progressLabel } from './labels'
import { followPointer, lean, straighten } from './pointer'

/** `ajar` slides the box out a little and lifts its lid. */
type State = 'closed' | 'ajar' | 'open'

type ButtonEvent = PointerEvent & { currentTarget: HTMLButtonElement }

/** How far a box has to be dragged before it opens by itself. */
const OPENS_AT = 0.85

/**
 * An archive box with the title on its label. Opening it brings out the case;
 * pressing the case opens the title.
 */
export function BoxCard(props: { item: ProgressItem; look: BoxSettings }) {
  let card!: HTMLElement
  let opener!: HTMLButtonElement
  let caseButton!: HTMLButtonElement
  const caseId = createUniqueId()
  const label = () =>
    progressLabel(props.item, settings().shelves[props.item.media].progress.boxDates[props.item.group], now())
  const [state, setState] = createSignal<State>('closed')

  const putAway = () => {
    if (card.contains(document.activeElement) && document.activeElement !== opener && state() === 'open') {
      opener.focus({ preventScroll: true })
    }
    setState('closed')
  }
  const toggle = (byKeyboard: boolean) => {
    if (state() === 'open') putAway()
    else {
      setState('open')
      // The case can take focus once it is no longer inert.
      if (byKeyboard) queueMicrotask(() => caseButton.focus({ preventScroll: true }))
    }
  }

  // Looking elsewhere puts the box away, except at the title it just opened.
  createEffect(
    () => state() === 'open',
    (open) => {
      if (!open) return
      const outside = (event: PointerEvent) => {
        if (!peeked() && !card.contains(event.target as Node)) putAway()
      }
      document.addEventListener('pointerdown', outside)
      return () => document.removeEventListener('pointerdown', outside)
    },
  )

  /** Follows the pointer along the direction in which the box slides out. */
  let pull: { id: number; x: number; y: number; dx: number; dy: number; length: number } | undefined
  let pulled = false
  const setPull = (progress: number) => card.style.setProperty('--pull', String(progress))
  const letGo = () => {
    pull = undefined
    card.style.removeProperty('transition')
    card.style.removeProperty('--pull')
  }
  const startPull = (event: ButtonEvent) => {
    pulled = false
    if (props.look.opening !== 'drag' || state() === 'open' || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    // Both ends of the slide are measured before anything is painted.
    card.style.transition = 'none'
    const centre = (progress: number) => {
      setPull(progress)
      const box = opener.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    const [out, rest] = [centre(1), centre(0)]
    const length = Math.hypot(out.x - rest.x, out.y - rest.y) || 1
    pull = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      dx: (out.x - rest.x) / length,
      dy: (out.y - rest.y) / length,
      length: Math.max(48, length),
    }
  }
  const movePull = (event: PointerEvent) => {
    if (pull?.id !== event.pointerId) return
    const distance = (event.clientX - pull.x) * pull.dx + (event.clientY - pull.y) * pull.dy
    const progress = Math.max(0, Math.min(1, distance / pull.length))
    if (progress > 0.05) pulled = true
    setPull(progress)
    if (progress >= OPENS_AT) {
      letGo()
      setState('open')
    }
  }

  /** Turns the case with the pointer, or by dragging it. */
  let turn: { id: number; x: number; y: number; width: number; height: number } | undefined
  let turned = false
  let resting: DOMRect | undefined
  const startTurn = (event: ButtonEvent) => {
    turned = false
    if (!props.look.draggable || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const { width, height } = event.currentTarget.getBoundingClientRect()
    turn = { id: event.pointerId, x: event.clientX, y: event.clientY, width, height }
  }
  const moveTurn = (event: ButtonEvent) => {
    if (turn?.id === event.pointerId) {
      const [x, y] = [event.clientX - turn.x, event.clientY - turn.y]
      if (Math.hypot(x, y) >= 6) turned = true
      lean(card, (x / turn.width) * 1.6, (y / turn.height) * 1.6)
    } else if (!props.look.draggable) {
      // The case moves under the pointer, so its resting place is the measure.
      resting ??= event.currentTarget.getBoundingClientRect()
      followPointer(event, resting, card)
    }
  }
  const endTurn = () => {
    turn = undefined
    resting = undefined
    straighten(card)
  }

  onCleanup(() => {
    pull = undefined
    turn = undefined
  })

  return (
    <article
      ref={(element) => (card = element)}
      class="box"
      data-state={state()}
      data-opening={props.look.opening}
      style={{ '--tint': props.item.tint ?? 'oklch(0.6 0.02 60)' }}
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse' && props.look.opening === 'hover' && state() === 'closed')
          setState('ajar')
      }}
      onPointerLeave={() => state() === 'ajar' && setState('closed')}
      onFocusIn={(event) => {
        if (
          props.look.opening === 'hover' &&
          state() === 'closed' &&
          event.target.matches(':focus-visible')
        ) {
          setState('ajar')
        }
      }}
      onFocusOut={(event) => {
        if (state() === 'ajar' && !card.contains(event.relatedTarget as Node | null)) setState('closed')
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || state() === 'closed') return
        event.stopPropagation()
        putAway()
      }}
    >
      {/* Keeps the pointer over the box while the box slides away from it. */}
      <span class="box-place" aria-hidden="true" onClick={() => opener.click()} />
      <div class="box-body">
        <span class="box-shade" aria-hidden="true" />
        <span class="box-wall box-inside box-floor" aria-hidden="true" />
        <span class="box-wall box-inside box-rear" aria-hidden="true" />
        <span class="box-wall box-left" aria-hidden="true" />
        <span class="box-wall box-right" aria-hidden="true" />
        <div id={caseId} class="box-lift" inert={state() !== 'open'}>
          <div class="box-carry">
            <div class="box-case">
              <span class="box-case-edge box-case-rear" aria-hidden="true" />
              <span class="box-case-edge box-case-left" aria-hidden="true" />
              <span class="box-case-edge box-case-right" aria-hidden="true" />
              <span class="box-case-edge box-case-top" aria-hidden="true" />
              <div class="box-case-front">
                <Cover
                  src={props.item.imageUrl}
                  title={props.item.title}
                  tint={props.item.tint}
                  class="aspect-auto h-full rounded-none"
                />
                <Show when={props.item.completedAt !== null}>
                  <StatusMark status={props.item.status} media={props.item.media} />
                </Show>
                <Show when={props.item.activity}>
                  {(activity) => (
                    <span class="figures absolute left-0 top-0 bg-background px-2 py-1 text-xs font-medium">
                      {playtime(activity().playtimeSeconds)}
                    </span>
                  )}
                </Show>
                <button
                  ref={(element) => (caseButton = element)}
                  type="button"
                  class={['box-case-open', { 'cursor-grab active:cursor-grabbing': props.look.draggable }]}
                  aria-label={`Open ${props.item.title}`}
                  onPointerDown={startTurn}
                  onPointerMove={moveTurn}
                  onPointerUp={endTurn}
                  onPointerCancel={endTurn}
                  onPointerLeave={() => !turn && endTurn()}
                  onClick={() => {
                    if (!turned) openPeek(props.item)
                    turned = false
                  }}
                />
                <TimelineLink
                  item={props.item}
                  class="absolute bottom-0 right-0 rounded-none bg-background text-foreground hover:bg-foreground hover:text-background"
                />
              </div>
            </div>
          </div>
        </div>
        <span class="box-lid" aria-hidden="true">
          <i class="box-lip" />
          <i class="box-lip box-lip-left" />
          <i class="box-lip box-lip-right" />
        </span>
        <div class="box-wall box-front">
          <div class="box-label">
            <h3 class="line-clamp-2">{props.item.title}</h3>
            <p>
              <OnAir item={props.item} class="mr-1 size-1.5 align-middle" />
              {label()}
            </p>
          </div>
          <button
            ref={(element) => (opener = element)}
            type="button"
            class="box-open"
            aria-expanded={state() === 'open' ? 'true' : 'false'}
            aria-controls={caseId}
            aria-label={`${state() === 'open' ? 'Put away' : 'Take out'} ${props.item.title}`}
            onPointerDown={startPull}
            onPointerMove={movePull}
            onPointerUp={() => pull && letGo()}
            onPointerCancel={() => pull && letGo()}
            onClick={(event) => {
              const byKeyboard = event.detail === 0
              // A box that opens by dragging ignores a plain press.
              const needsDrag = props.look.opening === 'drag' && state() !== 'open' && !byKeyboard
              if (!pulled && !needsDrag) toggle(byKeyboard)
              pulled = false
            }}
          />
        </div>
      </div>
    </article>
  )
}
