import { createMemo, For, Show } from 'solid-js'
import type { Media } from '~/api/types'
import { Button } from '~/components/ui/button'
import { today } from '~/lib/clock'
import { formatDate } from '~/lib/dates'
import { skipAll } from '~/lib/library'
import { isComplete, type Day } from './model'
import { TimelineCard } from './timeline-card'

export const dayId = (date: string) => `day-${date}`

export function DaySection(props: { day: Day; media: Media; first: boolean; highlighted: number | null }) {
  const open = createMemo(() => props.day.items.filter((item) => item.status === 'planned'))
  const isToday = createMemo(() => props.day.date === today())
  return (
    <section
      id={dayId(props.day.date)}
      data-day={props.day.date}
      aria-label={formatDate(props.day.date, 'long')}
      class="grid scroll-mt-40 gap-x-10 gap-y-5 border-t py-9 md:grid-cols-[9.5rem_1fr] lg:grid-cols-[12rem_1fr]"
    >
      <header class="flex items-end gap-4 self-start md:sticky md:top-40 md:block">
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
                  <i class="icon-[lucide--check] size-3.5" aria-hidden="true" />
                  {props.day.total === 1 ? 'Settled' : `All ${props.day.total} settled`}
                </span>
              }
            >
              {props.day.settled} of {props.day.total} settled
            </Show>
          </p>
        </div>
        <Show when={open().length > 0}>
          <Button
            variant="link"
            size="bare"
            class="ml-auto pb-1 text-[0.8125rem] font-normal text-muted hover:text-foreground md:mt-3 md:pb-0"
            onClick={() => void skipAll(props.media, open())}
          >
            Skip {open().length} not started
          </Button>
        </Show>
      </header>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(8.25rem,1fr))] gap-x-4 gap-y-7 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:gap-x-5">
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
