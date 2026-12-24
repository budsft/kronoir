import { useQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import { createMemo, For, Match, Show, Switch } from 'solid-js'
import { overviewQuery, progressQuery } from '~/api/queries'
import type { Counts, Layout, Media, ProgressItem, ProgressPage as ProgressData, Tab } from '~/api/types'
import { Async, Empty, Page, Skeleton } from '~/components/shell/page'
import { buttonVariants } from '~/components/ui/button'
import { mediaLabel } from '~/lib/media'
import { changeSettings, settings } from '~/lib/session'
import { BoxShelves } from './box-shelves'
import { CompactCard, PosterCard } from './cards'
import { GlassCard } from './glass-card'

const tabs: readonly Tab[] = ['current', 'stash', 'upcoming', 'completed']

export const isTab = (value: unknown): value is Tab => tabs.includes(value as Tab)

export const tabLabel = (tab: Tab, media: Media) =>
  ({
    current: media === 'game' ? 'Playing' : 'Watching',
    stash: 'Stash',
    upcoming: 'Upcoming',
    completed: 'Completed',
  })[tab]

const layouts: readonly { value: Layout; label: string; icon: string }[] = [
  { value: 'compact', label: 'Compact', icon: 'icon-[lucide--panel-left]' },
  { value: 'poster', label: 'Posters', icon: 'icon-[lucide--gallery-vertical]' },
  { value: 'glass', label: 'Glass3D', icon: 'icon-[lucide--gem]' },
  { value: 'boxes', label: 'TheBox', icon: 'icon-[lucide--package-open]' },
]

export function ProgressPage(props: { media: Media; tab: Tab }) {
  const layout = createMemo((): Layout => {
    const choice = settings().shelves[props.media].progress.views[props.tab]
    return choice === 'default' ? settings().layout.views[props.tab] : choice
  })
  return (
    <Page>
      <div class="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 pb-8 pt-8 sm:pt-12">
        <nav aria-label="Progress" class="no-scrollbar -mx-1 -my-3 flex gap-6 overflow-x-auto px-1 py-3 sm:gap-9">
          <For each={tabs}>
            {(tab) => (
              <Link
                to="/$media/progress"
                params={{ media: props.media }}
                search={tab === 'current' ? {} : { tab }}
                activeOptions={{ exact: true, includeSearch: true }}
                class="group whitespace-nowrap text-faint transition-colors hover:text-foreground aria-[current]:text-foreground"
              >
                <span class="display text-[clamp(1.75rem,3.6vw,3rem)]">{tabLabel(tab, props.media)}</span>
                <TabCount media={props.media} tab={tab} />
              </Link>
            )}
          </For>
        </nav>
        <LayoutSwitch media={props.media} tab={props.tab} value={layout()} />
      </div>
      <Async problem="This list could not be loaded" fallback={<ProgressSkeleton />}>
        <LoadedProgress media={props.media} tab={props.tab} layout={layout()} />
      </Async>
    </Page>
  )
}

/** How many titles a tab holds, once that is known. */
function TabCount(props: { media: Media; tab: Tab }) {
  const query = useQuery(() => overviewQuery())
  const count = createMemo(() => {
    if (query.status !== 'success') return null
    const counts: Counts | undefined = query.data.shelves.find((shelf) => shelf.media === props.media)?.counts
    if (!counts) return null
    // Current and upcoming share a status; only their list tells them apart.
    if (props.tab === 'stash') return counts.stashed
    if (props.tab === 'completed') return counts.finished + counts.dropped
    return null
  })
  return (
    <Show when={count()}>
      <sup class="figures ml-1.5 text-xs">{count()}</sup>
    </Show>
  )
}

function LayoutSwitch(props: { media: Media; tab: Tab; value: Layout }) {
  return (
    <div role="group" aria-label="View" class="ml-auto flex">
      <For each={layouts}>
        {(layout) => (
          <button
            type="button"
            aria-pressed={props.value === layout.value ? 'true' : 'false'}
            aria-label={layout.label}
            title={layout.label}
            class="flex size-9 items-center justify-center border-b border-transparent text-faint transition-colors hover:text-foreground aria-pressed:border-foreground aria-pressed:text-foreground"
            onClick={() =>
              void changeSettings({
                shelves: { [props.media]: { progress: { views: { [props.tab]: layout.value } } } },
              })
            }
          >
            <i class={[layout.icon, 'size-4.5']} aria-hidden="true" />
          </button>
        )}
      </For>
    </div>
  )
}

function LoadedProgress(props: { media: Media; tab: Tab; layout: Layout }) {
  const query = useQuery(() => progressQuery(props.media, props.tab))
  return (
    <Show when={query.data}>
      {(page) => (
        <Show
          when={page().airing.items.length + page().main.items.length > 0}
          fallback={<NothingHere media={props.media} tab={props.tab} />}
        >
          <Lists page={page()} media={props.media} tab={props.tab} layout={props.layout} />
        </Show>
      )}
    </Show>
  )
}

function Lists(props: { page: ProgressData; media: Media; tab: Tab; layout: Layout }) {
  const hidden = () => props.page.airing.hidden + props.page.main.hidden
  const split = () => props.page.airing.items.length > 0 && props.page.main.items.length > 0
  return (
    <>
      <Show when={props.page.airing.items.length > 0}>
        <Show when={split()}>
          <h2 class="mb-4 text-sm font-medium">On the air</h2>
        </Show>
        <Titles items={props.page.airing.items} media={props.media} layout={props.layout} />
      </Show>
      <Show when={props.page.main.items.length > 0}>
        <Show when={split()}>
          <h2 class="mb-4 mt-12 text-sm font-medium">Also watching</h2>
        </Show>
        <Titles items={props.page.main.items} media={props.media} layout={props.layout} />
      </Show>
      <Show when={hidden() > 0}>
        <p class="mt-10 text-sm text-muted">
          {hidden()} more {hidden() === 1 ? 'title is' : 'titles are'} left out by this list’s limit.{' '}
          <Link
            to="/$media/settings"
            params={{ media: props.media }}
            class="text-foreground underline decoration-line-strong underline-offset-4 hover:decoration-foreground"
          >
            Change the limit
          </Link>
        </p>
      </Show>
    </>
  )
}

const grids: Record<Exclude<Layout, 'boxes'>, string> = {
  compact: 'grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-5',
  poster: 'grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-5 gap-y-9 sm:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]',
  glass: 'grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-4 gap-y-10',
}

function Titles(props: { items: readonly ProgressItem[]; media: Media; layout: Layout }) {
  return (
    <Show
      when={props.layout !== 'boxes' ? props.layout : null}
      fallback={<BoxShelves media={props.media} items={props.items} />}
    >
      {(layout) => (
        <div class={['grid', grids[layout()]]}>
          <For each={props.items} keyed={(item) => item.id}>
            {(item) => (
              <Switch fallback={<CompactCard item={item()} />}>
                <Match when={layout() === 'poster'}>
                  <PosterCard item={item()} />
                </Match>
                <Match when={layout() === 'glass'}>
                  <GlassCard item={item()} />
                </Match>
              </Switch>
            )}
          </For>
        </div>
      )}
    </Show>
  )
}

function NothingHere(props: { media: Media; tab: Tab }) {
  const text = () =>
    ({
      current: ['Nothing in progress', 'Start something from the timeline or a search and it shows up here.'],
      stash: ['The stash is empty', 'Stash something you are watching or playing to pause it without losing your place.'],
      upcoming: ['Nothing to look forward to yet', 'Titles you follow before their release wait here.'],
      completed: ['Nothing completed yet', 'Finished and dropped titles collect here.'],
    })[props.tab]
  return (
    <Empty title={text()[0]!} message={text()[1]}>
      <Link
        to="/$media/timeline"
        params={{ media: props.media }}
        class={buttonVariants({ variant: 'outline' })}
      >
        Open the {mediaLabel[props.media]} timeline
      </Link>
    </Empty>
  )
}

function ProgressSkeleton() {
  return (
    <div role="status" aria-label="Loading" class={['grid', grids.compact]}>
      <For each={[0, 1, 2, 3, 4, 5, 6, 7]}>{() => <Skeleton class="aspect-[4/3] rounded-md" />}</For>
    </div>
  )
}
