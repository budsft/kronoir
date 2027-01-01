import { useInfiniteQuery, useQuery } from '@tanstack/solid-query'
import { createEffect, createMemo, createSignal, flush, For, Show, untrack } from 'solid-js'
import { achievementsQuery, activityQuery } from '~/api/queries'
import type { AchievementCard, ActivitySummary } from '~/api/types'
import { Async, Skeleton } from '~/components/shell/page'
import { Button } from '~/components/ui/button'
import { IconChoice } from '~/components/ui/icon-choice'
import { playtime } from '~/features/progress/labels'
import { AchievementIcon, achievementName, achievementText, tierOfUnlocked, unlockText } from './achievement'
import { AchievementGrid } from './achievement-grid'
import { Figure } from './play-history'
import { percent, totalOf } from './play-parts'
import { ExactShare, Tiers } from './rarity'

const layouts = [
  { value: 'grid', label: 'Grid', icon: 'icon-[lucide--layout-grid]' },
  { value: 'list', label: 'List', icon: 'icon-[lucide--list]' },
] as const

export function Achievements(props: { summary: ActivitySummary }) {
  const perUnlock = () =>
    props.summary.unlocked ? props.summary.playtimeSeconds / props.summary.unlocked : null
  return (
    <>
      <dl class="flex flex-wrap gap-x-10 gap-y-5">
        <Figure
          label="Unlocked"
          value={`${props.summary.unlocked} of ${totalOf(props.summary)}`}
          class="text-trophy"
        />
        <Figure label="Completion" value={`${percent(props.summary)}%`} />
        <Show when={perUnlock()}>
          {(seconds) => <Figure label="Time per unlock" value={playtime(seconds())} />}
        </Show>
      </dl>
      <Async problem="The achievements could not be loaded" fallback={<Skeleton class="mt-8 h-64" />}>
        <Rarities summary={props.summary} />
        <List summary={props.summary} />
      </Async>
    </>
  )
}

function Rarities(props: { summary: ActivitySummary }) {
  const query = useQuery(() => activityQuery(props.summary.appId))
  return (
    <div class="@container mt-5">
      <Tiers summary={props.summary} rarities={query.data.rarities} />
    </div>
  )
}

/** How many are on a page. The grid can be made longer by as many, and its columns divide them evenly. */
const STEP = { grid: 12, list: 8 }

function List(props: { summary: ActivitySummary }) {
  const appId = () => props.summary.appId
  const [layout, setLayout] = createSignal<keyof typeof STEP>('grid')
  const step = () => STEP[layout()]
  const [gridSize, setGridSize] = createSignal(STEP.grid)
  const size = () => (layout() === 'grid' ? gridSize() : STEP.list)
  /** The first one that is shown, which stays in sight when the layout changes. */
  const [at, setAt] = createSignal(0)
  const unlocked = useInfiniteQuery(() => achievementsQuery(appId(), 'unlocked'))
  const locked = useInfiniteQuery(() => achievementsQuery(appId(), 'locked'))
  const loaded = createMemo((): AchievementCard[] => [
    ...unlocked.data.pages.flatMap((page) => page.items),
    // Locked ones follow once every unlocked one is there.
    ...(unlocked.hasNextPage ? [] : locked.data.pages.flatMap((page) => page.items)),
  ])
  const isMore = () => unlocked.hasNextPage || locked.hasNextPage
  const total = () => (isMore() ? Math.max(props.summary.achievements, loaded().length + 1) : loaded().length)
  const start = () => at() - (at() % step())
  const end = () => Math.min(start() + size(), total())
  const items = createMemo(() => loaded().slice(start(), end()))
  const loadNext = () => void (unlocked.hasNextPage ? unlocked : locked).fetchNextPage()
  // Always some more than are shown, so that the next ones are there at once.
  createEffect(
    () => (isMore() && loaded().length < end() + size() ? loaded().length : null),
    (known) => {
      if (known !== null) untrack(loadNext)
    },
  )
  let foot: HTMLDivElement | undefined
  const showLess = () => {
    const before = foot!.getBoundingClientRect().top
    setGridSize(STEP.grid)
    flush()
    // What was below the grid would otherwise move away from under the pointer.
    window.scrollBy({ top: foot!.getBoundingClientRect().top - before, behavior: 'instant' })
  }
  return (
    <Show
      when={loaded().length > 0}
      fallback={<p class="mt-8 text-muted">This game has no achievements yet.</p>}
    >
      <div class="mt-6 flex items-center gap-1">
        <Show when={total() > step()}>
          <div class="-ml-2 flex items-center gap-1" role="group" aria-label="Pages of achievements">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Previous achievements"
              disabled={start() === 0}
              onClick={() => setAt(Math.max(0, start() - size()))}
            >
              <i class="icon-[lucide--chevron-left] size-4.5" aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Next achievements"
              disabled={end() >= total()}
              onClick={() => setAt(start() + size())}
            >
              <i class="icon-[lucide--chevron-right] size-4.5" aria-hidden="true" />
            </Button>
          </div>
          <p class="figures text-[0.8125rem] text-muted" aria-live="polite">
            {start() + 1}–{end()} of {total()}
          </p>
        </Show>
        <IconChoice label="View" class="ml-auto" value={layout()} options={layouts} onChange={setLayout} />
      </div>
      <Show
        when={layout() === 'grid'}
        fallback={
          <ul class="mt-2 divide-y border-y">
            <For each={items()} keyed={(item) => item.key}>
              {(item) => <Row appId={appId()} achievement={item()} />}
            </For>
          </ul>
        }
      >
        <AchievementGrid appId={appId()} items={items()} />
        <div ref={(element) => (foot = element)} class="mt-5 flex gap-2 empty:hidden">
          <Show when={end() < total()}>
            <Button variant="outline" onClick={() => setGridSize(size() + STEP.grid)}>
              Show more
            </Button>
          </Show>
          <Show when={size() > STEP.grid}>
            <Button variant="ghost" onClick={showLess}>
              Show less
            </Button>
          </Show>
        </div>
      </Show>
    </Show>
  )
}

function Row(props: { appId: number; achievement: AchievementCard }) {
  return (
    <li class="grid grid-cols-[3.5rem_1fr] items-center gap-x-5 gap-y-1 py-4 sm:grid-cols-[3.5rem_1fr_auto]">
      <AchievementIcon
        appId={props.appId}
        achievement={props.achievement}
        class="row-span-2 w-14 sm:row-span-1"
      />
      <div class="min-w-0">
        <h3 class={['font-medium', { 'text-muted': !props.achievement.unlocked }]}>
          {achievementName(props.achievement)}
        </h3>
        <Show when={achievementText(props.achievement)}>
          <p class="mt-0.5 text-sm text-muted">{achievementText(props.achievement)}</p>
        </Show>
      </div>
      {/* As wide as the longest pill, or the text would move when it changes. */}
      <div class="col-start-2 text-[0.8125rem] text-muted sm:col-start-3 sm:min-w-36 sm:text-right">
        <p>{unlockText(props.achievement)}</p>
        <Show when={props.achievement.rarity !== null}>
          <div class="mt-1 flex sm:justify-end" data-tier={tierOfUnlocked(props.achievement)}>
            <ExactShare share={props.achievement.rarity!} />
          </div>
        </Show>
      </div>
    </li>
  )
}
