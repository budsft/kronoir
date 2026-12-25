import { createMemo, createSignal, For, Show } from 'solid-js'
import { monthName } from '~/lib/dates'
import type { Month } from './layout'

/** Every month as a bar, as high as it had titles. Drag it to travel. */
export function MonthStrip(props: {
  months: readonly Month[]
  current: string
  onMove: (key: string, settle: boolean) => void
}) {
  let strip!: HTMLDivElement
  const [dragging, setDragging] = createSignal(false)
  const highest = createMemo(() => Math.max(3, ...props.months.map((month) => month.count)))
  const index = createMemo(() =>
    Math.max(
      0,
      props.months.findIndex((month) => month.key === props.current),
    ),
  )
  const january = createMemo(() => {
    const years = props.months.filter((month, position) => month.month === 1 || position === 0)
    // Labels need room; with many years only every second or fifth is named.
    const every = years.length > 24 ? 5 : years.length > 12 ? 2 : 1
    return years.filter((_, position) => position % every === 0)
  })
  const left = (position: number) => `${((position + 0.5) / props.months.length) * 100}%`
  const at = (event: PointerEvent) => {
    const box = strip.getBoundingClientRect()
    const position = Math.floor(((event.clientX - box.left) / box.width) * props.months.length)
    return props.months[Math.min(props.months.length - 1, Math.max(0, position))]!.key
  }
  const step = (event: KeyboardEvent) => {
    const target = {
      ArrowRight: props.months[index() + 1],
      ArrowLeft: props.months[index() - 1],
      PageDown: props.months[Math.min(props.months.length - 1, index() + 12)],
      PageUp: props.months[Math.max(0, index() - 12)],
      Home: props.months[0],
      End: props.months.at(-1),
    }[event.key]
    if (!target) return
    event.preventDefault()
    props.onMove(target.key, true)
  }
  const current = () => props.months[index()]
  return (
    <div class="min-w-48 flex-1 select-none pt-2">
      <div
        ref={(element) => (strip = element)}
        role="slider"
        tabindex="0"
        aria-label="Month"
        aria-valuemin={1}
        aria-valuemax={props.months.length}
        aria-valuenow={index() + 1}
        aria-valuetext={
          current() && `${monthName(current()!.month)} ${current()!.year}, ${current()!.count} titles`
        }
        class="relative h-8 cursor-ew-resize touch-pan-y rounded-xs"
        onKeyDown={step}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          setDragging(true)
          props.onMove(at(event), true)
        }}
        onPointerMove={(event) => dragging() && props.onMove(at(event), false)}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
      >
        <div class="absolute inset-0 flex items-end border-b border-line-strong" aria-hidden="true">
          <For each={props.months}>
            {(month) => (
              <span class="flex h-full flex-1 items-end justify-center">
                <Show when={month.count > 0}>
                  <span
                    class={[
                      'w-[64%] max-w-3 rounded-t-[3px]',
                      month.key === props.current ? 'bg-highlight' : 'bg-foreground/35',
                    ]}
                    style={{ height: `${10 + (month.count / highest()) * 90}%` }}
                  />
                </Show>
              </span>
            )}
          </For>
        </div>
        <span
          class={[
            'pointer-events-none absolute -bottom-1 -top-1 w-[3px] -translate-x-1/2 rounded-full bg-foreground shadow-[0_0_0_2px_var(--background)]',
            { 'transition-[left] duration-150 ease-out': !dragging() },
          ]}
          style={{ left: left(index()) }}
          aria-hidden="true"
        />
      </div>
      <div class="figures relative mt-1 h-4 text-[0.6875rem] text-faint" aria-hidden="true">
        <For each={january()}>
          {(month) => (
            <span
              class="absolute top-0"
              style={{ left: `${(props.months.indexOf(month) / props.months.length) * 100}%` }}
            >
              {month.year}
            </span>
          )}
        </For>
      </div>
    </div>
  )
}
