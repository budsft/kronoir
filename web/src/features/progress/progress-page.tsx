import { useQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import { createMemo, For, Match, Show, Switch } from 'solid-js'
import { overviewQuery, progressQuery } from '~/api/queries'
import type { Counts, Layout, Media, ProgressItem, ProgressPage as ProgressData, Tab } from '~/api/types'
import { Async, Empty, Page, Skeleton } from '~/components/shell/page'
import { RowTabs, rowTab } from '~/components/shell/row-tabs'
import { TopRow } from '~/components/shell/top-row'
import { buttonVariants } from '~/components/ui/button'
import { IconChoice } from '~/components/ui/icon-choice'
import { coverWidth } from '~/lib/covers'
import { mediaLabel } from '~/lib/media'
import { changeSettings, settings } from '~/lib/session'
import { BoxShelves } from './box-shelves'
import { CompactCard } from './cards'
import { GlassCard } from './glass-card'
import { boxesOf, layoutOptions } from './looks'
import { PosterCard } from './poster-card'

const tabs: readonly Tab[] = ['current', 'stash', 'upcoming', 'completed']

export const isTab = (value: unknown): value is Tab => tabs.includes(value as Tab)

const tabLabel = (tab: Tab, media: Media) =>
  ({
    current: media === 'game' ? 'Playing' : 'Watching',
    stash: 'Stash',
    upcoming: 'Upcoming',
    completed: 'Completed',
  })[tab]

export function ProgressPage(props: { media: Media; tab: Tab }) {
  const layout = createMemo((): Layout => {
    const choice = settings().shelves[props.media].progress.views[props.tab]
    return choice === 'default' ? settings().layout.views[props.tab] : choice
  })
  return (
    <Page>
      <TopRow
        media={props.media}
        tools={<LayoutSwitch media={props.media} tab={props.tab} value={layout()} />}
      >
        <RowTabs label="Progress">
          <For each={tabs}>
            {(tab) => (
              <Link
                to="/$media/progress"
                params={{ media: props.media }}
                search={tab === 'current' ? {} : { tab }}
                activeOptions={{ exact: true, includeSearch: true }}
                class={rowTab}
              >
                {tabLabel(tab, props.media)}
                <TabCount media={props.media} tab={tab} />
              </Link>
            )}
          </For>
        </RowTabs>
      </TopRow>
      <Async
        problem="This list could not be loaded"
        fallback={<ProgressSkeleton media={props.media} layout={layout()} />}
      >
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
      <sup class="figures ml-1 font-sans text-xs tracking-normal">{count()}</sup>
    </Show>
  )
}

function LayoutSwitch(props: { media: Media; tab: Tab; value: Layout }) {
  return (
    <IconChoice
      label="View"
      class="max-sm:mb-3"
      value={props.value}
      options={layoutOptions}
      onChange={(layout) =>
        void changeSettings({ shelves: { [props.media]: { progress: { views: { [props.tab]: layout } } } } })
      }
    />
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
  /** Shelves are one piece of furniture, so everything goes onto the same one. */
  const shelved = createMemo(() =>
    props.layout === 'boxes' ? [...props.page.airing.items, ...props.page.main.items] : [],
  )
  return (
    <>
      <Show when={props.layout === 'boxes'}>
        <BoxShelves look={boxesOf(props.media)} items={shelved()} width={coverWidth('boxes', props.media)} />
      </Show>
      <Show when={props.layout !== 'boxes' && props.page.airing.items.length > 0}>
        <Show when={split()}>
          <h2 class="mb-3 text-sm font-medium">On the air</h2>
        </Show>
        <Titles items={props.page.airing.items} media={props.media} layout={props.layout} />
      </Show>
      <Show when={props.layout !== 'boxes' && props.page.main.items.length > 0}>
        <Show when={split()}>
          <h2 class="mb-3 mt-9 text-sm font-medium">Also watching</h2>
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
  compact: 'wide-covers gap-5',
  poster: 'covers',
  glass: 'wide-covers gap-3 pt-3',
}

function Titles(props: { items: readonly ProgressItem[]; media: Media; layout: Layout }) {
  const layout = () => (props.layout === 'boxes' ? 'compact' : props.layout)
  return (
    <div class={grids[layout()]} style={{ '--cover': coverWidth(layout(), props.media) }}>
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
  )
}

function NothingHere(props: { media: Media; tab: Tab }) {
  const text = () =>
    ({
      current: ['Nothing in progress', 'Start something from the timeline or a search and it shows up here.'],
      stash: [
        'The stash is empty',
        'Stash something you are watching or playing to pause it without losing your place.',
      ],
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

/** Boxes come with their shelves, so until then their places look like compact cards. */
function ProgressSkeleton(props: { media: Media; layout: Layout }) {
  const layout = () => (props.layout === 'boxes' ? 'compact' : props.layout)
  return (
    <div
      role="status"
      aria-label="Loading"
      class={grids[layout()]}
      style={{ '--cover': coverWidth(layout(), props.media) }}
    >
      <For each={[0, 1, 2, 3, 4, 5, 6, 7]}>
        {() => (
          <Skeleton
            class={layout() === 'poster' ? 'mb-3.5 aspect-[2/3] rounded-md' : 'aspect-[4/3] rounded-lg'}
          />
        )}
      </For>
    </div>
  )
}
