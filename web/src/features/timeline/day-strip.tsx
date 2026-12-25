import { createMemo, createSignal, For, Show } from 'solid-js'
import { outOfSight } from '~/components/ui/edge-button'
import { today } from '~/lib/clock'
import { daysBetween, formatDate, monthShort } from '~/lib/dates'
import { createNearness } from '~/lib/nearness'
import { datesOf } from '~/lib/periods'
import { isComplete, type Day } from './model'

type Props = {
  startsOn: string
  endsOn: string
  days: readonly Day[]
  /** The day currently being read. */
  date: string | null
  /** `settle` is false while dragging, so the page can follow without easing. */
  onMove: (date: string, settle: boolean) => void
}

/** Where the pointer is on the strip, and the day it holds. */
type Pointer = {
  pointed: string | null
  dragged: string | null
  onPoint: (date: string | null) => void
  onDrag: (date: string | null) => void
}

const countOf = (day: Day | undefined) =>
  day ? `${day.total} ${day.total === 1 ? 'title' : 'titles'}` : 'nothing new'

/**
 * A round button in the middle of the right edge. Pressing it draws it out
 * into a strip with every day of the period.
 */
export function DayStrip(props: Props) {
  const [open, setOpen] = createSignal(false)
  const [pointed, setPointed] = createSignal<string | null>(null)
  const [dragged, setDragged] = createSignal<string | null>(null)
  const near = createNearness((x, y) => x > innerWidth - 150 && Math.abs(y / innerHeight - 0.5) < 0.3)
  let knob!: HTMLButtonElement
  return (
    <div
      class={[
        'fixed inset-y-0 right-1 z-30 my-auto h-fit transition-[translate,opacity] duration-300 ease-out',
        // Touch always sees half of it, so that it covers as little as it can.
        !open() && 'pointer-coarse:translate-x-6',
        !open() && !near() && `translate-x-14 ${outOfSight}`,
      ]}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open()) return
        setOpen(false)
        knob.focus()
      }}
    >
      <div
        class={[
          'relative flex w-13 flex-col overflow-hidden rounded-[1.625rem] border border-line-strong bg-raised shadow-float transition-[height] duration-500 ease-out',
          open()
            ? 'h-[min(46rem,calc(100dvh-8.5rem))] pointer-coarse:h-[min(46rem,calc(100dvh-18rem))]'
            : 'h-13',
        ]}
      >
        <div
          class={[
            'min-h-0 flex-1 overflow-hidden transition-opacity',
            open() ? 'opacity-100 delay-150 duration-300' : 'opacity-0 duration-100',
          ]}
          inert={!open()}
        >
          <div class="h-full pb-1 pt-4">
            <Slider
              {...props}
              pointed={pointed()}
              dragged={dragged()}
              onPoint={setPointed}
              onDrag={setDragged}
            />
          </div>
        </div>
        <button
          ref={(element) => (knob = element)}
          type="button"
          class="flex h-[calc(3.25rem-2px)] w-full shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:text-highlight -outline-offset-4"
          aria-expanded={open() ? 'true' : 'false'}
          aria-label={open() ? 'Close the strip of days' : 'Open the strip of days'}
          title={open() ? 'Close' : 'Days'}
          onClick={() => setOpen(!open())}
        >
          <i
            class={[
              open()
                ? 'icon-[lucide--chevron-right]'
                : 'icon-[lucide--calendar-range] pointer-coarse:-translate-x-2.5',
              'size-5',
            ]}
            aria-hidden="true"
          />
        </button>
      </div>
      <Show when={open()}>
        <Reading {...props} shown={dragged() ?? pointed() ?? props.date ?? props.startsOn} />
      </Show>
    </div>
  )
}

const middleOf = (position: number, count: number) => `${((position + 0.5) / count) * 100}%`

/** Names the day under the pointer, or the one being read, beside the strip. */
function Reading(props: Props & { shown: string }) {
  const count = createMemo(() => datesOf(props.startsOn, props.endsOn).length)
  const position = createMemo(() =>
    Math.min(count() - 1, Math.max(0, daysBetween(props.startsOn, props.shown))),
  )
  const day = createMemo(() => props.days.find((entry) => entry.date === props.shown))
  return (
    <div class="pointer-events-none absolute inset-x-0 bottom-14 top-4" aria-hidden="true">
      <p
        class="figures absolute right-full mr-2 -translate-y-1/2 whitespace-nowrap rounded-full border border-line-strong bg-raised px-3 py-1.5 text-[0.8125rem] shadow-float transition-[top] duration-150 ease-out"
        style={{ top: middleOf(position(), count()) }}
      >
        <span class="font-medium">{formatDate(props.shown, 'short')}</span>
        <span class="ml-2 text-muted">{countOf(day())}</span>
      </p>
    </div>
  )
}

/**
 * Every day as a bar, from the first at the top: its length is how many titles
 * arrive, the solid part how many are settled. Drag it, or use the arrow keys.
 */
function Slider(props: Props & Pointer) {
  let strip!: HTMLDivElement
  const dates = createMemo(() => datesOf(props.startsOn, props.endsOn))
  const byDate = createMemo(() => new Map(props.days.map((day) => [day.date, day])))
  const highest = createMemo(() => Math.max(4, ...props.days.map((day) => day.total)))
  const index = createMemo(() => {
    const date = props.dragged ?? props.date
    return date === null ? 0 : Math.min(dates().length - 1, Math.max(0, daysBetween(props.startsOn, date)))
  })
  const current = createMemo(() => dates()[index()] ?? props.startsOn)
  const todayIndex = createMemo(() => dates().indexOf(today()))
  const middle = (position: number) => middleOf(position, dates().length)
  /** The names of the months, or every fifth day of a single one. */
  const marks = createMemo(() => {
    const manyMonths = dates().length > 31
    return dates().flatMap((date, position) => {
      const day = Number(date.slice(8))
      const label = manyMonths ? monthShort(Number(date.slice(5, 7))) : String(day)
      const named = manyMonths ? day === 1 : day === 1 || day % 5 === 0
      return named && position !== todayIndex() ? [{ label, top: middle(position) }] : []
    })
  })

  const describe = (date: string) => {
    const day = byDate().get(date)
    const state = day ? (isComplete(day) ? ', complete' : `, ${day.settled} settled`) : ''
    return `${formatDate(date, 'long')}, ${countOf(day)}${state}`
  }
  const dateAt = (event: PointerEvent) => {
    const bounds = strip.getBoundingClientRect()
    const position = Math.floor(((event.clientY - bounds.top) / bounds.height) * dates().length)
    return dates()[Math.min(dates().length - 1, Math.max(0, position))]!
  }
  const release = (event: PointerEvent) => {
    if (props.dragged === null) return
    props.onDrag(null)
    props.onMove(dateAt(event), true)
  }
  const step = (event: KeyboardEvent) => {
    const known = props.days.map((day) => day.date)
    const here = current()
    const next = known.find((date) => date > here)
    const previous = known.findLast((date) => date < here)
    const target = {
      ArrowDown: next,
      ArrowRight: next,
      ArrowUp: previous,
      ArrowLeft: previous,
      Home: known[0],
      End: known.at(-1),
    }[event.key]
    if (target === undefined) return
    event.preventDefault()
    props.onMove(target, true)
  }

  return (
    <div
      ref={(element) => (strip = element)}
      role="slider"
      tabindex="0"
      aria-label="Day"
      aria-orientation="vertical"
      aria-valuemin={1}
      aria-valuemax={dates().length}
      aria-valuenow={index() + 1}
      aria-valuetext={describe(current())}
      class="relative h-full cursor-ns-resize touch-none select-none rounded-md -outline-offset-2"
      onKeyDown={step}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        const date = dateAt(event)
        props.onDrag(date)
        props.onMove(date, false)
      }}
      onPointerMove={(event) => {
        const date = dateAt(event)
        if (event.pointerType === 'mouse') props.onPoint(date)
        if (props.dragged === null || date === props.dragged) return
        props.onDrag(date)
        props.onMove(date, false)
      }}
      onPointerLeave={() => props.onPoint(null)}
      onPointerUp={release}
      onPointerCancel={() => props.onDrag(null)}
    >
      <div class="absolute inset-y-0 left-6 right-2 flex flex-col" aria-hidden="true">
        <For each={dates()}>
          {(date) => <Bar day={byDate().get(date)} highest={highest()} pointed={props.pointed === date} />}
        </For>
      </div>
      <div
        class="figures absolute inset-y-0 left-2 text-[0.625rem] leading-none text-faint"
        aria-hidden="true"
      >
        <For each={marks()}>
          {(mark) => (
            <span class="absolute -translate-y-1/2" style={{ top: mark.top }}>
              {mark.label}
            </span>
          )}
        </For>
      </div>
      <Show when={todayIndex() >= 0}>
        <span
          class="pointer-events-none absolute left-2 right-2.5 h-0.5 -translate-y-1/2 rounded-full bg-now"
          style={{ top: middle(todayIndex()) }}
          aria-hidden="true"
        />
      </Show>
      <span
        class={[
          'pointer-events-none absolute inset-x-1 h-1 -translate-y-1/2 rounded-full bg-foreground shadow-[0_0_0_2px_var(--raised)]',
          { 'transition-[top] duration-200 ease-out': props.dragged === null },
        ]}
        style={{ top: middle(index()) }}
        aria-hidden="true"
      />
    </div>
  )
}

function Bar(props: { day: Day | undefined; highest: number; pointed: boolean }) {
  return (
    <span class="flex min-h-0 flex-1 items-center justify-end">
      <Show when={props.day}>
        {(day) => (
          <span
            class={[
              'flex h-[62%] max-h-2 justify-end overflow-hidden rounded-full',
              props.pointed ? 'bg-foreground/45' : 'bg-foreground/22',
            ]}
            style={{ width: `${30 + (day().total / props.highest) * 70}%` }}
          >
            <span
              class={[
                'block rounded-full transition-[width] duration-300 ease-out',
                isComplete(day()) ? 'bg-finished' : 'bg-foreground/80',
              ]}
              style={{ width: `${(day().settled / day().total) * 100}%` }}
            />
          </span>
        )}
      </Show>
    </span>
  )
}
