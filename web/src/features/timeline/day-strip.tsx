import { createMemo, createSignal, For, Show } from 'solid-js'
import { today } from '~/lib/clock'
import { daysBetween, formatDate, monthName } from '~/lib/dates'
import { datesOf } from '~/lib/periods'
import { isComplete, type Day } from './model'

/**
 * Every day of the period as a bar: its height is how many titles arrive, the
 * solid part is how many are settled. Drag it, or use the arrow keys, to move.
 */
export function DayStrip(props: {
  startsOn: string
  endsOn: string
  days: readonly Day[]
  /** The day currently being read. */
  date: string | null
  /** `settle` is false while dragging, so the page can follow without easing. */
  onMove: (date: string, settle: boolean) => void
}) {
  let strip!: HTMLDivElement
  const [dragged, setDragged] = createSignal<string | null>(null)
  const dates = createMemo(() => datesOf(props.startsOn, props.endsOn))
  const byDate = createMemo(() => new Map(props.days.map((day) => [day.date, day])))
  const highest = createMemo(() => Math.max(4, ...props.days.map((day) => day.total)))
  const index = createMemo(() => {
    const date = dragged() ?? props.date
    return date === null ? 0 : Math.min(dates().length - 1, Math.max(0, daysBetween(props.startsOn, date)))
  })
  const current = createMemo(() => dates()[index()] ?? props.startsOn)
  const todayIndex = createMemo(() => dates().indexOf(today()))
  const center = (position: number) => `${((position + 0.5) / dates().length) * 100}%`
  const manyMonths = createMemo(() => dates().length > 31)
  /** The names of the months, or every fifth day of a single one. */
  const marks = createMemo(() =>
    dates().flatMap((date, position) => {
      const day = Number(date.slice(8))
      if (manyMonths()) {
        const left = `${(position / dates().length) * 100}%`
        return day === 1 ? [{ label: monthName(Number(date.slice(5, 7))), left }] : []
      }
      return day === 1 || day % 5 === 0 ? [{ label: String(day), left: center(position) }] : []
    }),
  )

  const describe = (date: string) => {
    const day = byDate().get(date)
    if (!day) return `${formatDate(date, 'long')}, nothing new`
    const titles = `${day.total} ${day.total === 1 ? 'title' : 'titles'}`
    return `${formatDate(date, 'long')}, ${titles}, ${isComplete(day) ? 'complete' : `${day.settled} settled`}`
  }

  const dateAt = (event: PointerEvent) => {
    const bounds = strip.getBoundingClientRect()
    const position = Math.floor(((event.clientX - bounds.left) / bounds.width) * dates().length)
    return dates()[Math.min(dates().length - 1, Math.max(0, position))]!
  }
  const release = (event: PointerEvent) => {
    if (dragged() === null) return
    setDragged(null)
    props.onMove(dateAt(event), true)
  }
  const step = (event: KeyboardEvent) => {
    const known = props.days.map((day) => day.date)
    const here = current()
    const target = {
      ArrowRight: known.find((date) => date > here),
      ArrowUp: known.find((date) => date > here),
      ArrowLeft: known.findLast((date) => date < here),
      ArrowDown: known.findLast((date) => date < here),
      Home: known[0],
      End: known.at(-1),
    }[event.key]
    if (target === undefined) return
    event.preventDefault()
    props.onMove(target, true)
  }

  return (
    <div class="select-none pb-6 pt-8">
      <div
        ref={(element) => (strip = element)}
        role="slider"
        tabindex="0"
        aria-label="Day"
        aria-valuemin={1}
        aria-valuemax={dates().length}
        aria-valuenow={index() + 1}
        aria-valuetext={describe(current())}
        class="relative h-14 cursor-ew-resize touch-pan-y"
        onKeyDown={step}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          const date = dateAt(event)
          setDragged(date)
          props.onMove(date, false)
        }}
        onPointerMove={(event) => {
          if (dragged() === null) return
          const date = dateAt(event)
          if (date !== dragged()) {
            setDragged(date)
            props.onMove(date, false)
          }
        }}
        onPointerUp={release}
        onPointerCancel={() => setDragged(null)}
      >
        <div class="absolute inset-0 flex items-end border-b border-line-strong" aria-hidden="true">
          <For each={dates()}>
            {(date) => {
              const day = createMemo(() => byDate().get(date))
              return (
                <span class="flex h-full flex-1 items-end justify-center">
                  <Show when={day()}>
                    {(entry) => (
                      <span
                        class="flex w-[62%] max-w-3 flex-col justify-end bg-foreground/22"
                        style={{ height: `${12 + (entry().total / highest()) * 88}%` }}
                      >
                        <span
                          class="block bg-foreground transition-[height] duration-300 ease-out"
                          style={{ height: `${(entry().settled / entry().total) * 100}%` }}
                        />
                      </span>
                    )}
                  </Show>
                </span>
              )
            }}
          </For>
        </div>
        <Show when={todayIndex() >= 0}>
          <span
            class="pointer-events-none absolute -bottom-1.5 top-0 w-0.5 -translate-x-1/2 bg-now"
            style={{ left: center(todayIndex()) }}
            aria-hidden="true"
          />
        </Show>
        <div
          class={[
            'pointer-events-none absolute -bottom-1 -top-1.5 flex -translate-x-1/2 flex-col items-center',
            { 'transition-[left] duration-200 ease-out': dragged() === null },
          ]}
          style={{ left: center(index()) }}
          aria-hidden="true"
        >
          <span class="figures absolute bottom-full mb-1 whitespace-nowrap text-xs font-medium">
            {formatDate(current(), 'short')}
          </span>
          <span class="h-full w-[3px] bg-foreground shadow-[0_0_0_2px_var(--background)]" />
        </div>
      </div>
      <div class="figures relative mt-2 h-4 text-xs text-faint" aria-hidden="true">
        <For each={marks()}>
          {(mark) => (
            <span
              class={['absolute top-0', { '-translate-x-1/2': !manyMonths() }]}
              style={{ left: mark.left }}
            >
              {mark.label}
            </span>
          )}
        </For>
        <Show when={todayIndex() >= 0}>
          <span
            class="absolute top-0 -translate-x-1/2 bg-background px-1 font-medium text-now"
            style={{ left: center(todayIndex()) }}
          >
            Today
          </span>
        </Show>
      </div>
    </div>
  )
}
