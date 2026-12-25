import { useQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import type { JSX } from '@solidjs/web'
import { createMemo, For, Show } from 'solid-js'
import { overviewQuery } from '~/api/queries'
import type { Media, Overview, ProgressItem, ShelfCounts, Status } from '~/api/types'
import { Cover } from '~/components/cover'
import { Async, Page, Skeleton } from '~/components/shell/page'
import { TopRow } from '~/components/shell/top-row'
import { buttonVariants } from '~/components/ui/button'
import { cardLabel, OnAir } from '~/features/progress/cards'
import { openPeek } from '~/features/title/peek-state'
import { today } from '~/lib/clock'
import { coverWidth } from '~/lib/covers'
import { ahead, daysBetween, formatDate, formatTime, localDate } from '~/lib/dates'
import { allMedia, mediaIcon, mediaLabel, statusColor } from '~/lib/media'
import { visibleShelves } from '~/lib/session'

export function TodayPage() {
  return (
    <Page>
      <TopRow>
        <h1 class="display whitespace-nowrap text-[clamp(1.625rem,6vw,2.5rem)]">
          {formatDate(today(), 'month')} <span class="figures text-now">{Number(today().slice(8))}</span>
        </h1>
        <p class="mt-1 text-muted">{formatDate(today(), 'weekday')}</p>
      </TopRow>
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
    <section class="grid gap-x-8 gap-y-4 border-t py-6 first-of-type:border-t-0 first-of-type:pt-3 md:grid-cols-[8.5rem_1fr] lg:grid-cols-[10rem_1fr]">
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
    <div class="covers" style={{ '--cover': coverWidth('timeline') }}>
      <For each={props.items} keyed={(item) => `${item.media}-${item.id}`}>
        {(item) => <Arrival item={item()} label={props.label(item())} />}
      </For>
    </div>
  )
}

function Arrival(props: { item: ProgressItem; label: string }) {
  let art!: HTMLDivElement
  return (
    <article class="group relative min-w-0">
      <div ref={(element) => (art = element)} class="rounded-md lit">
        <Cover src={props.item.imageUrl} title={props.item.title} tint={props.item.tint} eager />
      </div>
      <h3 class="mt-3 text-sm font-medium leading-snug">
        <button
          type="button"
          class="line-clamp-2 text-left after:absolute after:inset-0 focus-visible:outline-none"
          onClick={() => openPeek(props.item, art)}
        >
          {props.item.title}
        </button>
      </h3>
      <p class="mt-0.5 flex items-center gap-1.5 text-[0.8125rem] text-muted">
        <OnAir item={props.item} class="shrink-0" />
        <span class="truncate">{props.label}</span>
      </p>
    </article>
  )
}

function Agenda(props: { items: readonly ProgressItem[] }) {
  return (
    <ol class="-my-3 divide-y">
      <For each={props.items} keyed={(item) => `${item.media}-${item.id}`}>
        {(item) => {
          const date = () => item().releasedOn ?? today()
          return (
            <li class="group relative flex items-center gap-5 rounded-md py-3 transition-colors hover:bg-wash sm:-mx-3 sm:px-3">
              <p class="w-16 shrink-0" aria-label={formatDate(date(), 'long')}>
                <span class="display figures block text-4xl">{Number(date().slice(8))}</span>
                <span class="text-[0.8125rem] text-muted">{formatDate(date(), 'monthShort')}</span>
              </p>
              <Cover src={item().imageUrl} title="" tint={item().tint} class="w-11 shrink-0 rounded-xs" />
              <div class="min-w-0 flex-1">
                <button
                  type="button"
                  class="block max-w-full truncate rounded-xs text-left font-medium after:absolute after:inset-0"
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
      { count: watching, label: media() === 'game' ? 'playing' : 'watching', status: 'watching' },
      { count: stashed, label: 'stashed', status: 'stashed' },
      { count: finished, label: 'finished', status: 'finished' },
      { count: dropped, label: 'dropped', status: 'dropped' },
      { count: skipped, label: 'skipped', status: 'skipped' },
    ].filter((part): part is typeof part & { status: Status } => part.count > 0)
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
            <p class="figures flex items-center gap-1.5 text-sm text-muted">
              <span
                class="size-2 rounded-full bg-(--status)"
                style={{ '--status': statusColor(part.status) }}
                aria-hidden="true"
              />
              <span class="font-medium text-foreground">{part.count.toLocaleString()}</span> {part.label}
            </p>
          )}
        </For>
        <Show when={props.shelf.counts.total === 0}>
          <p class="text-sm text-muted">Nothing tracked yet</p>
        </Show>
      </div>
      <div class="mt-3 flex h-1.5 gap-0.5" aria-hidden="true">
        <For each={parts()}>
          {(part) => (
            <span
              class="rounded-full bg-(--status)"
              style={{ 'flex-grow': part.count, '--status': statusColor(part.status) }}
            />
          )}
        </For>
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
    <div class="py-8">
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
    <div role="status" aria-label="Loading your overview" class="py-3">
      <div class="covers md:ml-[10.5rem] lg:ml-[12rem]" style={{ '--cover': coverWidth('timeline') }}>
        <For each={[0, 1, 2, 3, 4, 5]}>{() => <Skeleton class="aspect-[2/3]" />}</For>
      </div>
    </div>
  )
}
