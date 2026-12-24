import { Link } from '@tanstack/solid-router'
import { createMemo, Show } from 'solid-js'
import type { ProgressItem } from '~/api/types'
import { Cover } from '~/components/cover'
import { StatusMark } from '~/components/status-mark'
import { openPeek } from '~/features/title/peek-state'
import { now } from '~/lib/clock'
import { cn } from '~/lib/cn'
import { periodOf, periodSlug } from '~/lib/periods'
import { settings } from '~/lib/session'
import { playtime, progressLabel } from './labels'

export const cardLabel = (item: ProgressItem) =>
  progressLabel(item, settings().shelves[item.media].progress.cardDates[item.group], now())

/** Shows that a title is on the air today. */
export function OnAir(props: { item: ProgressItem; class?: string }) {
  return (
    <Show when={props.item.airsToday}>
      <span class={['inline-flex size-2 rounded-full bg-now', props.class]} title="Airs today">
        <span class="sr-only">Airs today</span>
      </span>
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
              'relative z-10 inline-flex size-9 items-center justify-center rounded-sm text-muted transition-colors hover:bg-wash-strong hover:text-foreground',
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

const cover =
  'after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-foreground'

/** Cover and text side by side at 4:3, on a ground taken from the cover. */
export function CompactCard(props: { item: ProgressItem }) {
  return (
    <article
      class="@container group relative grid aspect-[4/3] grid-cols-2 overflow-hidden rounded-md bg-tint"
      style={{ '--tint': props.item.tint ?? 'oklch(0.6 0 0)' }}
    >
      <div class="relative">
        <Cover
          src={props.item.imageUrl}
          title={props.item.title}
          tint={props.item.tint}
          class="h-full rounded-none transition-transform duration-500 ease-out group-hover:scale-[1.025]"
        />
        <Show when={props.item.completedAt !== null}>
          <StatusMark status={props.item.status} media={props.item.media} />
        </Show>
      </div>
      <div class="flex min-w-0 flex-col p-4">
        <p class="flex items-start gap-2 text-[0.8125rem] leading-snug text-muted">
          <OnAir item={props.item} class="mt-1.5 shrink-0" />
          {cardLabel(props.item)}
        </p>
        <h3 class="display mt-3 text-[clamp(1.25rem,6.6cqi,1.75rem)] leading-[1.08]">
          <button
            type="button"
            class={['line-clamp-4 text-left [overflow-wrap:anywhere]', cover]}
            onClick={() => openPeek(props.item)}
          >
            {props.item.title}
          </button>
        </h3>
        <div class="mt-auto flex items-end justify-between gap-2 pt-2">
          <span class="figures text-[0.8125rem] text-muted">
            {props.item.activity && playtime(props.item.activity.playtimeSeconds)}
          </span>
          <TimelineLink item={props.item} class="-mb-2 -mr-2" />
        </div>
      </div>
    </article>
  )
}

/** The whole cover, with its name and date below. */
export function PosterCard(props: { item: ProgressItem }) {
  return (
    <article class="group relative min-w-0">
      <div class="relative">
        <Cover src={props.item.imageUrl} title={props.item.title} tint={props.item.tint} />
        <Show when={props.item.completedAt !== null}>
          <StatusMark status={props.item.status} media={props.item.media} />
        </Show>
        <Show when={props.item.activity}>
          {(activity) => (
            <span class="figures absolute bottom-0 right-0 bg-background px-2 py-1 text-xs font-medium">
              {playtime(activity().playtimeSeconds)}
            </span>
          )}
        </Show>
      </div>
      <div class="mt-3 flex items-start justify-between gap-2">
        <div class="min-w-0">
          <h3 class="text-[0.9375rem] font-medium leading-snug">
            <button
              type="button"
              class={[
                'line-clamp-2 text-left decoration-line-strong underline-offset-3 group-hover:underline',
                cover,
              ]}
              onClick={() => openPeek(props.item)}
            >
              {props.item.title}
            </button>
          </h3>
          <p class="mt-0.5 flex items-center gap-2 text-[0.8125rem] text-muted">
            <OnAir item={props.item} class="shrink-0" />
            {cardLabel(props.item)}
          </p>
        </div>
        <TimelineLink item={props.item} class="-mr-2 -mt-1.5 shrink-0" />
      </div>
    </article>
  )
}
