import { Link } from '@tanstack/solid-router'
import { createMemo, Show } from 'solid-js'
import type { ProgressItem } from '~/api/types'
import { Cover } from '~/components/cover'
import { OnAirBadge } from '~/components/on-air'
import { StatusMark } from '~/components/status-mark'
import { openPeek } from '~/features/title/peek-state'
import { now } from '~/lib/clock'
import { cn } from '~/lib/cn'
import { periodOf, periodSlug } from '~/lib/periods'
import { settings } from '~/lib/session'
import { playtime, progressLabel } from './labels'

export const cardLabel = (item: ProgressItem) =>
  progressLabel(item, settings().shelves[item.media].progress.cardDates[item.group], now())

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

/** Cover and text side by side at 4:3, on a ground taken from the cover. */
export function CompactCard(props: { item: ProgressItem }) {
  let art!: HTMLDivElement
  return (
    <article
      class="@container group relative grid aspect-[4/3] grid-cols-2 overflow-hidden rounded-lg bg-tint lit"
      style={{ '--tint': props.item.tint ?? 'oklch(0.6 0 0)' }}
    >
      <div ref={(element) => (art = element)} class="relative overflow-hidden">
        <Cover
          src={props.item.imageUrl}
          title={props.item.title}
          tint={props.item.tint}
          class="h-full rounded-none"
        />
        <Show when={props.item.completedAt !== null}>
          <StatusMark status={props.item.status} media={props.item.media} />
        </Show>
        <OnAirBadge item={props.item} />
      </div>
      <div class="flex min-w-0 flex-col p-4">
        <p class="text-[0.8125rem] leading-snug text-muted">{cardLabel(props.item)}</p>
        <h3 class="display mt-3 text-[clamp(1.25rem,6.6cqi,1.75rem)] leading-[1.08]">
          <button
            type="button"
            class="line-clamp-4 text-left [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:outline-none"
            onClick={() => openPeek(props.item, art)}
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
