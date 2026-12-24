import { useQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import type { JSX } from '@solidjs/web'
import { createMemo, For, Show } from 'solid-js'
import { overviewQuery } from '~/api/queries'
import type { Media, Overview, ProgressItem, ShelfCounts } from '~/api/types'
import { Cover } from '~/components/cover'
import { Async, Page, Skeleton } from '~/components/shell/page'
import { PhoneTools, visibleShelves } from '~/components/shell/rail'
import { buttonVariants } from '~/components/ui/button'
import { cardLabel, OnAir } from '~/features/progress/cards'
import { openPeek } from '~/features/title/peek-state'
import { today } from '~/lib/clock'
import { ahead, daysBetween, formatDate, formatTime, localDate } from '~/lib/dates'
import { allMedia, mediaIcon, mediaLabel } from '~/lib/media'

export function TodayPage() {
  return (
    <Page class="pt-10 sm:pt-14">
      <header class="pb-10 sm:pb-14">
        <div class="flex items-center justify-between">
          <p class="text-lg text-muted">{formatDate(today(), 'weekday')}</p>
          <PhoneTools />
        </div>
        <h1 class="display mt-1 text-[clamp(3.75rem,13vw,11.5rem)] leading-[0.86]">
          {formatDate(today(), 'month')} <span class="figures text-now">{Number(today().slice(8))}</span>
        </h1>
      </header>
      <Async problem="Your overview could not be loaded" fallback={<TodaySkeleton />}>
        <Loaded />
      </Async>
    </Page>
  )
}

function Loaded() {
  const query = useQuery(() => overviewQuery())
  return (
    <Show when={query.data}>
      {(overview) => (
        <Show when={overview().shelves.some((shelf) => shelf.counts.total > 0)} fallback={<FirstSteps />}>
          <Sections overview={overview()} />
        </Show>
      )}
    </Show>
  )
}

function Section(props: { title: string; note?: string; children: JSX.Element }) {
  return (
    <section class="grid gap-x-10 gap-y-5 border-t py-9 md:grid-cols-[9.5rem_1fr] lg:grid-cols-[12rem_1fr]">
      <header>
        <h2 class="text-sm font-medium">{props.title}</h2>
        <Show when={props.note}>
          <p class="figures mt-0.5 text-[0.8125rem] text-muted">{props.note}</p>
        </Show>
      </header>
      <div class="min-w-0">{props.children}</div>
    </section>
  )
}

function Sections(props: { overview: Overview }) {
  return (
    <>
      <Section title="On today">
        <Show
          when={props.overview.onToday.length > 0}
          fallback={<p class="text-muted">Nothing you follow airs or comes out today.</p>}
        >
          <Covers items={props.overview.onToday} label={todayLabel} />
        </Show>
      </Section>
      <Show when={props.overview.inRotation.length > 0}>
        <Section title="In rotation" note="Started most recently">
          <Covers items={props.overview.inRotation} label={cardLabel} />
        </Section>
      </Show>
      <Show when={props.overview.comingUp.length > 0}>
        <Section title="Coming up" note="In the next 60 days">
          <Agenda items={props.overview.comingUp} />
        </Section>
      </Show>
      <Section title="Shelves">
        <ul class="-my-4 divide-y">
          <For each={props.overview.shelves.filter((shelf) => visibleShelves().includes(shelf.media))}>
            {(shelf) => <Shelf shelf={shelf} />}
          </For>
        </ul>
        <OtherShelves />
      </Section>
    </>
  )
}

/** When it airs today, or that it is out. */
function todayLabel(item: ProgressItem) {
  if (!item.airsToday) return 'Out today'
  const next = item.nextAiringAt
  if (next === null) return 'Airs today'
  return localDate(next) === today() ? `Airs at ${formatTime(next)}` : 'Aired today'
}

function Covers(props: { items: readonly ProgressItem[]; label: (item: ProgressItem) => string }) {
  return (
    <div class="grid grid-cols-[repeat(auto-fill,minmax(8.25rem,1fr))] gap-x-4 gap-y-7 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:gap-x-5">
      <For each={props.items} keyed={(item) => `${item.media}-${item.id}`}>
        {(item) => (
          <article class="group relative min-w-0">
            <Cover src={item().imageUrl} title={item().title} tint={item().tint} eager />
            <h3 class="mt-2.5 text-sm font-medium leading-snug">
              <button
                type="button"
                class="line-clamp-2 text-left decoration-line-strong underline-offset-3 after:absolute after:inset-0 group-hover:underline focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-4 focus-visible:after:outline-foreground"
                onClick={() => openPeek(item())}
              >
                {item().title}
              </button>
            </h3>
            <p class="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] text-muted">
              <OnAir item={item()} class="shrink-0" />
              <span class="truncate">{props.label(item())}</span>
            </p>
          </article>
        )}
      </For>
    </div>
  )
}

function Agenda(props: { items: readonly ProgressItem[] }) {
  return (
    <ol class="-my-3 divide-y">
      <For each={props.items} keyed={(item) => `${item.media}-${item.id}`}>
        {(item) => {
          const date = () => item().releasedOn ?? today()
          return (
            <li class="group relative flex items-center gap-5 py-3">
              <p class="w-16 shrink-0" aria-label={formatDate(date(), 'long')}>
                <span class="display figures block text-4xl">{Number(date().slice(8))}</span>
                <span class="text-[0.8125rem] text-muted">{formatDate(date(), 'monthShort')}</span>
              </p>
              <Cover src={item().imageUrl} title="" tint={item().tint} class="w-11 shrink-0" />
              <div class="min-w-0 flex-1">
                <button
                  type="button"
                  class="block max-w-full truncate text-left font-medium decoration-line-strong underline-offset-3 after:absolute after:inset-0 group-hover:underline"
                  onClick={() => openPeek(item())}
                >
                  {item().title}
                </button>
                <p class="text-[0.8125rem] text-muted">
                  {mediaLabel[item().media]}
                  <Show when={(item().seasonNumber ?? 0) > 1}>, season {item().seasonNumber}</Show>
                </p>
              </div>
              <p class="shrink-0 text-sm text-muted">{ahead(daysBetween(today(), date()))}</p>
            </li>
          )
        }}
      </For>
    </ol>
  )
}

function Shelf(props: { shelf: ShelfCounts }) {
  const media = () => props.shelf.media
  const parts = createMemo(() => {
    const { watching, stashed, finished, dropped, skipped } = props.shelf.counts
    return [
      { count: watching, label: media() === 'game' ? 'playing' : 'watching', bar: 'bg-foreground' },
      { count: stashed, label: 'stashed', bar: 'bg-foreground/60' },
      { count: finished, label: 'finished', bar: 'bg-foreground/35' },
      { count: dropped, label: 'dropped', bar: 'bg-foreground/20' },
      { count: skipped, label: 'skipped', bar: 'bg-foreground/10' },
    ].filter((part) => part.count > 0)
  })
  return (
    <li class="group relative py-4">
      <div class="flex flex-wrap items-baseline gap-x-7 gap-y-1">
        <Link
          to="/$media/progress"
          params={{ media: media() }}
          class="display w-28 text-[1.75rem] after:absolute after:inset-0"
        >
          {mediaLabel[media()]}
        </Link>
        <For each={parts()}>
          {(part) => (
            <p class="figures text-sm text-muted">
              <span class="font-medium text-foreground">{part.count.toLocaleString()}</span> {part.label}
            </p>
          )}
        </For>
        <Show when={props.shelf.counts.total === 0}>
          <p class="text-sm text-muted">Nothing tracked yet</p>
        </Show>
      </div>
      <div class="mt-3 flex h-1 gap-px overflow-hidden" aria-hidden="true">
        <For each={parts()}>{(part) => <span class={part.bar} style={{ 'flex-grow': part.count }} />}</For>
      </div>
    </li>
  )
}

function OtherShelves() {
  const others = () => allMedia.filter((media) => !visibleShelves().includes(media))
  return (
    <Show when={others().length > 0}>
      <p class="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted">
        Start another shelf:
        <For each={others()}>{(media) => <TimelineButton media={media} />}</For>
      </p>
    </Show>
  )
}

const TimelineButton = (props: { media: Media }) => (
  <Link
    to="/$media/timeline"
    params={{ media: props.media }}
    class={buttonVariants({ variant: 'outline', size: 'sm' })}
  >
    <i class={[mediaIcon[props.media], 'size-4']} aria-hidden="true" />
    {mediaLabel[props.media]}
  </Link>
)

function FirstSteps() {
  return (
    <div class="border-t py-12">
      <h2 class="display text-4xl">Start with a timeline</h2>
      <p class="mt-4 max-w-prose text-muted">
        Pick what you follow. Its timeline shows everything that comes out, day by day. Watch what interests
        you, skip the rest, and your own story builds up from there.
      </p>
      <div class="mt-8 flex flex-wrap gap-3">
        <For each={allMedia}>{(media) => <TimelineButton media={media} />}</For>
      </div>
    </div>
  )
}

function TodaySkeleton() {
  return (
    <div role="status" aria-label="Loading your overview" class="border-t py-9">
      <div class="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-5 md:ml-[calc(12rem+2.5rem)]">
        <For each={[0, 1, 2, 3, 4, 5]}>{() => <Skeleton class="aspect-[2/3]" />}</For>
      </div>
    </div>
  )
}
