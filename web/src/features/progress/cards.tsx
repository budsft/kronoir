import { Link } from '@tanstack/solid-router'
import { createMemo, Show } from 'solid-js'
import type { ProgressItem } from '~/api/types'
import { now } from '~/lib/clock'
import { cn } from '~/lib/cn'
import { periodOf, periodSlug } from '~/lib/periods'
import { settings } from '~/lib/session'
import { dateParts, playtimeInWords, playtimeShort, progressLabel, type DateParts } from './labels'

const chosenDate = (item: ProgressItem) => settings().shelves[item.media].progress.cardDates[item.group]

export const cardLabel = (item: ProgressItem) => progressLabel(item, chosenDate(item), now())
export const cardDate = (item: ProgressItem) => dateParts(item, chosenDate(item), now())

/** Longer dates leave out their verb on a narrow card. */
const LONG_DATE = 15

/** A date as chosen in the settings, and the other way while its card is looked at. */
export function CardDate(props: {
  date: DateParts
  /** Leaves the verb to screen readers, where something beside the date says it. */
  terse?: boolean
}) {
  return (
    <span class="card-date">
      <span class="card-date-when">
        <Show when={props.date.verb}>
          <span
            class={{
              'sr-only': props.terse ?? false,
              'card-date-verb': `${props.date.verb} ${props.date.when}`.length > LONG_DATE,
            }}
          >
            {props.date.verb}{' '}
          </span>
        </Show>
        <span>{props.date.when}</span>
      </span>
      <Show when={props.date.also}>
        <span class="card-date-also">{props.date.also}</span>
      </Show>
    </span>
  )
}

/** Play time as short as it can be, beside a clock. Screen readers get it in words. */
export function ShortPlaytime(props: { seconds: number; clock?: string }) {
  return (
    <>
      <i class={['icon-[lucide--clock] size-[1em] shrink-0', props.clock]} aria-hidden="true" />
      <span class="sr-only">Played for {playtimeInWords(props.seconds)}</span>
      <span aria-hidden="true">{playtimeShort(props.seconds)}</span>
    </>
  )
}

/** The play time in a dark lens that can be read on every cover. */
export function PlaytimeLens(props: { item: ProgressItem }) {
  return (
    <Show when={props.item.activity}>
      {(activity) => (
        <span class="playtime-lens figures">
          <ShortPlaytime seconds={activity().playtimeSeconds} />
        </span>
      )}
    </Show>
  )
}

/** Goes to the title's day on the timeline. */
export function TimelineLink(props: { item: ProgressItem; class?: string }) {
  return (
    <Show when={props.item.releasedOn}>
      {(date) => {
        const period = createMemo(() => periodOf(props.item.media, date()))
        return (
          <Link
            to="/$media/timeline/$year/$period"
            params={{
              media: props.item.media,
              year: String(period().year),
              period: periodSlug(props.item.media, period().period),
            }}
            search={{ date: date(), title: props.item.id }}
            class={cn(
              'relative z-10 inline-flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-wash-strong hover:text-foreground',
              props.class,
            )}
            aria-label={`Show ${props.item.title} on the timeline`}
            title="Show on the timeline"
          >
            <i class="icon-[lucide--calendar-days] size-4" aria-hidden="true" />
          </Link>
        )
      }}
    </Show>
  )
}
