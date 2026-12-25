import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import type { Media } from '~/api/types'
import { CloseButton, Dialog, DialogContent } from '~/components/ui/dialog'
import { today } from '~/lib/clock'
import { daysBetween, formatDate, monthName, monthShort } from '~/lib/dates'
import { datesOf, periodName, type Period } from '~/lib/periods'
import { isComplete, nearestDay, type Day } from './model'

type Props = {
  media: Media
  period: Period
  startsOn: string
  endsOn: string
  days: readonly Day[]
  /** The day being read when the map opens. */
  date: string | null
  onChoose: (date: string) => void
  onClose: () => void
}

/** The whole period as a dial. Its hand is dragged to a day to go there. */
export function TimeMap(props: Props & { open: boolean }) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        variant="full"
        hideTitle
        title="Time map"
        initialFocus="[data-dial]"
        // It opens out of its button in the corner, and closes back into it.
        class="[--corner:calc(100%-2.6rem)_calc(100%-2.6rem)] [clip-path:circle(150%_at_var(--corner))] transition-[clip-path] duration-700 ease-out data-starting-style:[clip-path:circle(0%_at_var(--corner))] data-ending-style:duration-450 data-ending-style:[clip-path:circle(0%_at_var(--corner))]"
      >
        <Show when={props.open}>
          <Dial {...props} />
        </Show>
      </DialogContent>
    </Dialog>
  )
}

const CENTER = 500
/** Bars stand on this ring and grow outwards. */
const RING = 372
const TALLEST = 96

const point = (angle: number, radius: number) => {
  const radians = ((angle - 90) * Math.PI) / 180
  return [CENTER + Math.cos(radians) * radius, CENTER + Math.sin(radians) * radius] as const
}

function Dial(props: Props) {
  let dial!: SVGSVGElement
  const dates = createMemo(() => datesOf(props.startsOn, props.endsOn))
  const byDate = createMemo(() => new Map(props.days.map((day) => [day.date, day])))
  const highest = createMemo(() => Math.max(4, ...props.days.map((day) => day.total)))
  const step = createMemo(() => 360 / dates().length)
  const [chosen, setChosen] = createSignal(() => props.date ?? props.startsOn)
  const [dragging, setDragging] = createSignal(false)
  const angleOf = (date: string) => daysBetween(props.startsOn, date) * step()

  // The hand takes the short way round instead of sweeping back past the top.
  const [turn, setTurn] = createSignal(0)
  createEffect(
    () => angleOf(chosen()),
    (angle) => {
      setTurn((current) => current + ((((angle - current) % 360) + 540) % 360) - 180)
    },
  )

  const day = createMemo(() => byDate().get(chosen()))
  const complete = createMemo(() => props.days.length > 0 && props.days.every(isComplete))
  const open = createMemo(() => props.days.reduce((sum, entry) => sum + entry.total - entry.settled, 0))

  const dateAt = (event: PointerEvent) => {
    const box = dial.getBoundingClientRect()
    const x = event.clientX - box.left - box.width / 2
    const y = event.clientY - box.top - box.height / 2
    // Near the middle the direction is a matter of pixels.
    if (Math.hypot(x, y) < box.width * 0.08) return chosen()
    const angle = ((Math.atan2(y, x) * 180) / Math.PI + 450) % 360
    return dates()[Math.round(angle / step()) % dates().length]!
  }
  /** Lands on the nearest day that has something, and goes there. */
  const settle = (date: string) => {
    setDragging(false)
    const nearest = nearestDay(props.days, date)
    if (!nearest) return
    setChosen(nearest.date)
    setTimeout(() => props.onChoose(nearest.date), nearest.date === date ? 160 : 420)
  }
  const press = (event: KeyboardEvent) => {
    const known = props.days.map((entry) => entry.date)
    const target = {
      ArrowRight: known.find((date) => date > chosen()),
      ArrowDown: known.find((date) => date > chosen()),
      ArrowLeft: known.findLast((date) => date < chosen()),
      ArrowUp: known.findLast((date) => date < chosen()),
      Home: known[0],
      End: known.at(-1),
    }[event.key]
    if (event.key === 'Enter' || event.key === ' ') settle(chosen())
    else if (target) setChosen(target)
    else return
    event.preventDefault()
  }
  const describe = () => {
    const entry = day()
    if (!entry) return `${formatDate(chosen(), 'long')}, nothing new`
    return `${formatDate(chosen(), 'long')}, ${entry.total} ${entry.total === 1 ? 'title' : 'titles'}, ${entry.settled} settled`
  }
  const summary = () => {
    const entry = day()
    if (!entry) return 'Nothing new'
    return isComplete(entry) ? `All ${entry.total} settled` : `${entry.settled} of ${entry.total} settled`
  }

  return (
    <div class="grid min-h-dvh items-center gap-x-16 gap-y-8 px-6 py-8 max-lg:content-center lg:grid-cols-[minmax(0,19rem)_1fr] lg:px-16">
      <CloseButton class="fixed right-5 top-5 z-10" />
      <div class="max-lg:text-center">
        <h2 class="display text-5xl lg:text-6xl">
          {periodName(props.media, props.period.period)}{' '}
          <span class="figures italic text-muted">{props.period.year}</span>
        </h2>
        <p class="mt-4 text-muted" aria-live="polite">
          <Show when={!complete()} fallback="Every title of this period is settled.">
            {open()} {open() === 1 ? 'title is' : 'titles are'} still open. Drag the hand to a day and let go.
          </Show>
        </p>
      </div>
      <div
        role="slider"
        tabindex="0"
        data-dial
        aria-label="Day on the dial"
        aria-valuemin={1}
        aria-valuemax={dates().length}
        aria-valuenow={dates().indexOf(chosen()) + 1}
        aria-valuetext={describe()}
        class="mx-auto aspect-square w-[min(100%,calc(100dvh-7rem),54rem)] touch-none select-none rounded-full outline-offset-8 lg:w-[min(100%,calc(100dvh-4rem),56rem)]"
        onKeyDown={press}
      >
        <svg
          ref={(element) => (dial = element)}
          viewBox="0 0 1000 1000"
          class={['size-full', dragging() ? 'cursor-grabbing' : 'cursor-grab']}
          onPointerDown={(event) => {
            if (event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            setDragging(true)
            setChosen(dateAt(event))
          }}
          onPointerMove={(event) => dragging() && setChosen(dateAt(event))}
          onPointerUp={(event) => dragging() && settle(dateAt(event))}
          onPointerCancel={() => setDragging(false)}
          aria-hidden="true"
        >
          <circle cx={CENTER} cy={CENTER} r="492" fill="transparent" />
          <For each={dates()}>
            {(date) => (
              <Mark
                date={date}
                angle={angleOf(date)}
                width={step()}
                day={byDate().get(date)}
                highest={highest()}
              />
            )}
          </For>
          <MonthNames dates={dates()} angleOf={angleOf} />
          <g
            style={{ transform: `rotate(${turn()}deg)`, 'transform-origin': `${CENTER}px ${CENTER}px` }}
            class={
              dragging() ? 'transition-transform duration-75' : 'transition-transform duration-500 ease-out'
            }
          >
            <line
              x1={CENTER}
              y1={CENTER - 168}
              x2={CENTER}
              y2={CENTER - RING + 4}
              class="stroke-foreground"
              stroke-width="5"
            />
            <circle cx={CENTER} cy={CENTER - RING + 4} r="9" class="fill-foreground" />
          </g>
          <text x={CENTER} y={CENTER - 92} text-anchor="middle" class="fill-muted text-[1.625rem]">
            {formatDate(chosen(), 'weekday')}
          </text>
          <text
            x={CENTER}
            y={CENTER + 66}
            text-anchor="middle"
            class={[
              'figures font-display text-[11.5rem] tracking-tight',
              chosen() === today() ? 'fill-now' : 'fill-foreground',
            ]}
          >
            {Number(chosen().slice(8))}
          </text>
          <text x={CENTER} y={CENTER + 118} text-anchor="middle" class="fill-muted text-[1.625rem]">
            {monthName(Number(chosen().slice(5, 7)))}
          </text>
          <text
            x={CENTER}
            y={CENTER + 158}
            text-anchor="middle"
            class="figures fill-foreground text-[1.375rem] font-medium"
          >
            {summary()}
          </text>
        </svg>
      </div>
    </div>
  )
}

/** A day on the ring: a tick, and a bar when something arrives. */
function Mark(props: { date: string; angle: number; width: number; day: Day | undefined; highest: number }) {
  const isToday = () => props.date === today()
  const line = (from: number, to: number) => {
    const [x1, y1] = point(props.angle, from)
    const [x2, y2] = point(props.angle, to)
    return { x1, y1, x2, y2 }
  }
  const thickness = () => Math.min(15, props.width * 3.6)
  const height = () => 16 + ((props.day?.total ?? 0) / props.highest) * (TALLEST - 16)
  const settled = () => (props.day ? (props.day.settled / props.day.total) * height() : 0)
  return (
    <>
      <line
        {...line(RING - 16, RING - 6)}
        class={isToday() ? 'stroke-now' : 'stroke-line-strong'}
        stroke-width={isToday() ? 5 : 2}
      />
      <Show when={props.day}>
        <line
          {...line(RING, RING + height())}
          class="stroke-foreground/22"
          stroke-width={thickness()}
          stroke-linecap="round"
        />
        <Show when={settled() > 0}>
          <line
            {...line(RING, RING + settled())}
            class={isComplete(props.day!) ? 'stroke-finished' : 'stroke-foreground'}
            stroke-width={thickness()}
            stroke-linecap="round"
          />
        </Show>
      </Show>
      <Show when={isToday()}>
        <line {...line(RING - 16, RING - 44)} class="stroke-now" stroke-width="5" />
      </Show>
    </>
  )
}

/** Where each month of a season begins. */
function MonthNames(props: { dates: readonly string[]; angleOf: (date: string) => number }) {
  const starts = createMemo(() => {
    if (props.dates.length <= 31) return []
    return props.dates
      .filter((date) => date.endsWith('-01'))
      .map((date) => ({ date, at: point(props.angleOf(date) + 5, RING - 52) }))
  })
  return (
    <For each={starts()}>
      {({ date, at: [x, y] }) => (
        <text x={x} y={y} text-anchor="middle" dominant-baseline="middle" class="fill-faint text-[1.25rem]">
          {monthShort(Number(date.slice(5, 7)))}
        </text>
      )}
    </For>
  )
}
