import { createMemo, For, Show } from 'solid-js'
import type { Media } from '~/api/types'
import { Button } from '~/components/ui/button'
import { today } from '~/lib/clock'
import { coverWidth } from '~/lib/covers'
import { formatDate } from '~/lib/dates'
import { skipAll } from '~/lib/library'
import { isComplete, type Day } from './model'
import { TimelineCard } from './timeline-card'

export const dayId = (date: string) => `day-${date}`

/** The date on the left, what arrives on the right. */
export const dayGrid = 'grid gap-x-8 gap-y-4 md:grid-cols-[8.5rem_1fr] lg:grid-cols-[10rem_1fr]'

type Props = { day: Day; media: Media; first: boolean; highlighted: number | null }

export function DaySection(props: Props) {
  return (
    <Show when={props.day.items.length > 0} fallback={<HiddenDay day={props.day} media={props.media} />}>
      <FullDay {...props} />
    </Show>
  )
}

function FullDay(props: Props) {
  const isToday = createMemo(() => props.day.date === today())
  return (
    <section
      id={dayId(props.day.date)}
      data-day={props.day.date}
      aria-label={formatDate(props.day.date, 'long')}
      class={`${dayGrid} scroll-mt-20 border-t py-6 first-of-type:border-t-0 first-of-type:pt-3 md:scroll-mt-0`}
    >
      <header class="flex items-end gap-4 self-start md:sticky md:top-[calc(var(--top)+1rem)] md:block">
        <p class={['display figures text-6xl lg:text-7xl', { 'text-now': isToday() }]} aria-hidden="true">
          {Number(props.day.date.slice(8))}
        </p>
        <div class="pb-1 md:mt-3 md:pb-0">
          <h2 class="text-sm font-medium">{isToday() ? 'Today' : formatDate(props.day.date, 'weekday')}</h2>
          <p class="figures text-[0.8125rem] text-muted">
            <Show
              when={!isComplete(props.day)}
              fallback={
                <span class="inline-flex items-center gap-1.5">
                  <i class="icon-[lucide--circle-check] size-3.5 text-finished" aria-hidden="true" />
                  {props.day.total === 1 ? 'Settled' : `All ${props.day.total} settled`}
                </span>
              }
            >
              {props.day.settled} of {props.day.total} settled
            </Show>
          </p>
        </div>
        <SkipOpen day={props.day} media={props.media} class="ml-auto pb-1 md:mt-2.5 md:pb-0" />
      </header>
      <div class="covers" style={{ '--cover': coverWidth('timeline', props.media) }}>
        <For each={props.day.items} keyed={(item) => item.id}>
          {(item, index) => (
            <TimelineCard
              item={item()}
              eager={props.first && index() < 6}
              highlighted={props.highlighted === item().id}
            />
          )}
        </For>
      </div>
    </section>
  )
}

/** A day of which a filter hides every title takes one line, on which it can still be settled. */
function HiddenDay(props: { day: Day; media: Media }) {
  const isToday = createMemo(() => props.day.date === today())
  return (
    <section
      id={dayId(props.day.date)}
      data-day={props.day.date}
      aria-label={formatDate(props.day.date, 'long')}
      class={`${dayGrid} scroll-mt-20 items-baseline border-t py-2.5 text-[0.8125rem] text-muted first-of-type:border-t-0 max-md:flex max-md:gap-x-4 md:scroll-mt-0`}
    >
      <div class="flex items-baseline gap-2.5">
        <p class={['display figures text-2xl', { 'text-now': isToday() }]} aria-hidden="true">
          {Number(props.day.date.slice(8))}
        </p>
        <h2 class="font-medium">{isToday() ? 'Today' : formatDate(props.day.date, 'weekday')}</h2>
      </div>
      <SkipOpen day={props.day} media={props.media} class="items-baseline gap-x-3 max-md:ml-auto md:flex" />
    </section>
  )
}

/** Skips the rest of a day, and says how much of it is out of sight. */
function SkipOpen(props: { day: Day; media: Media; class: string }) {
  const open = createMemo(() => [
    ...props.day.items.filter((item) => item.status === 'planned'),
    ...props.day.hidden,
  ])
  const hidden = createMemo(() => props.day.hidden.length)
  return (
    <Show when={open().length > 0}>
      <div class={props.class}>
        <Button
          variant="link"
          size="bare"
          class="text-[0.8125rem] font-normal text-muted hover:text-foreground"
          onClick={() => void skipAll(props.media, open())}
        >
          Skip {open().length} not started
        </Button>
        <Show when={hidden() > 0}>
          <p class="text-xs text-faint">
            {hidden() === open().length ? 'Hidden by your filter' : `${hidden()} of them hidden`}
          </p>
        </Show>
      </div>
    </Show>
  )
}
