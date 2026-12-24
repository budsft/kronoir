import { useInfiniteQuery } from '@tanstack/solid-query'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { achievementsQuery } from '~/api/queries'
import type { AchievementCard, ActivitySummary } from '~/api/types'
import { Async, Skeleton } from '~/components/shell/page'
import { Button } from '~/components/ui/button'
import { playtime } from '~/features/progress/labels'
import {
  AchievementIcon,
  achievementName,
  achievementText,
  isRare,
  rarityText,
  unlockText,
} from './achievement'
import { Figure } from './play-history'

const STEP = 12

export function Achievements(props: { summary: ActivitySummary }) {
  const share = () =>
    props.summary.achievements ? Math.min(100, (props.summary.unlocked / props.summary.achievements) * 100) : 0
  const perUnlock = () =>
    props.summary.unlocked ? props.summary.playtimeSeconds / props.summary.unlocked : null
  return (
    <>
      <dl class="flex flex-wrap gap-x-10 gap-y-5">
        <Figure
          label="Unlocked"
          value={`${props.summary.unlocked} of ${props.summary.achievements}`}
        />
        <Figure label="Completion" value={`${Math.floor(share())}%`} />
        <Show when={perUnlock()}>
          {(seconds) => <Figure label="Time per unlock" value={playtime(seconds())} />}
        </Show>
      </dl>
      <div
        class="mt-5 h-1 bg-wash-strong"
        role="progressbar"
        aria-label="Achievements unlocked"
        aria-valuemin={0}
        aria-valuemax={props.summary.achievements}
        aria-valuenow={props.summary.unlocked}
      >
        <span class="block h-full bg-foreground transition-[width] duration-500 ease-out" style={{ width: `${share()}%` }} />
      </div>
      <Async problem="The achievements could not be loaded" fallback={<Skeleton class="mt-8 h-64" />}>
        <List appId={props.summary.appId} />
      </Async>
    </>
  )
}

function List(props: { appId: number }) {
  const [layout, setLayout] = createSignal<'list' | 'grid'>('list')
  const [count, setCount] = createSignal(STEP)
  const unlocked = useInfiniteQuery(() => achievementsQuery(props.appId, 'unlocked'))
  const locked = useInfiniteQuery(() => achievementsQuery(props.appId, 'locked'))
  const loaded = createMemo((): AchievementCard[] => [
    ...unlocked.data.pages.flatMap((page) => page.items),
    // Locked ones follow once every unlocked one is there.
    ...(unlocked.hasNextPage ? [] : locked.data.pages.flatMap((page) => page.items)),
  ])
  const more = () => loaded().length > count() || unlocked.hasNextPage || locked.hasNextPage
  const showMore = async () => {
    const wanted = count() + STEP
    if (loaded().length < wanted) {
      if (unlocked.hasNextPage) await unlocked.fetchNextPage()
      else if (locked.hasNextPage) await locked.fetchNextPage()
    }
    setCount(wanted)
  }
  return (
    <Show
      when={loaded().length > 0}
      fallback={<p class="mt-8 text-muted">This game has no achievements yet.</p>}
    >
      <div role="group" aria-label="View" class="mt-6 flex justify-end">
        <For
          each={[
            { value: 'list' as const, label: 'List', icon: 'icon-[lucide--list]' },
            { value: 'grid' as const, label: 'Grid', icon: 'icon-[lucide--layout-grid]' },
          ]}
        >
          {(option) => (
            <button
              type="button"
              aria-pressed={layout() === option.value ? 'true' : 'false'}
              aria-label={option.label}
              title={option.label}
              class="flex size-9 items-center justify-center border-b border-transparent text-faint transition-colors hover:text-foreground aria-pressed:border-foreground aria-pressed:text-foreground"
              onClick={() => setLayout(option.value)}
            >
              <i class={[option.icon, 'size-4.5']} aria-hidden="true" />
            </button>
          )}
        </For>
      </div>
      <Show when={layout() === 'list'} fallback={<Grid appId={props.appId} items={loaded().slice(0, count())} />}>
        <ul class="mt-2 divide-y border-y">
          <For each={loaded().slice(0, count())} keyed={(item) => item.key}>
            {(item) => (
              <li class="grid grid-cols-[3.5rem_1fr] items-center gap-x-5 gap-y-1 py-4 sm:grid-cols-[3.5rem_1fr_auto]">
                <AchievementIcon appId={props.appId} achievement={item()} class="row-span-2 w-14 sm:row-span-1" />
                <div class="min-w-0">
                  <h3 class={['font-medium', { 'text-muted': !item().unlocked }]}>{achievementName(item())}</h3>
                  <Show when={achievementText(item())}>
                    <p class="mt-0.5 text-sm text-muted">{achievementText(item())}</p>
                  </Show>
                </div>
                <p class="col-start-2 text-[0.8125rem] text-muted sm:col-start-3 sm:text-right">
                  <span class="block">{unlockText(item())}</span>
                  <Show when={rarityText(item())}>
                    <span class={['block', { 'font-medium text-foreground': isRare(item()) }]}>
                      {rarityText(item())}
                    </span>
                  </Show>
                </p>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={more()}>
        <Button
          variant="outline"
          class="mt-5"
          disabled={unlocked.isFetchingNextPage || locked.isFetchingNextPage}
          onClick={() => void showMore()}
        >
          Show more
        </Button>
      </Show>
    </Show>
  )
}

/** Pictures only; the chosen one is described above them. */
function Grid(props: { appId: number; items: readonly AchievementCard[] }) {
  const [chosen, setChosen] = createSignal<string | null>(null)
  const shown = createMemo(() => props.items.find((item) => item.key === chosen()) ?? props.items[0])
  return (
    <>
      <div class="mt-2 min-h-16 border-t pt-4" aria-live="polite">
        <Show when={shown()}>
          {(item) => (
            <>
              <p>
                <span class="font-medium">{achievementName(item())}</span>{' '}
                <span class="text-muted">{achievementText(item())}</span>
              </p>
              <p class="mt-0.5 text-[0.8125rem] text-muted">
                {[unlockText(item()), rarityText(item())].filter(Boolean).join(', ')}
              </p>
            </>
          )}
        </Show>
      </div>
      <div class="mt-4 grid grid-cols-[repeat(auto-fill,minmax(3.75rem,1fr))] gap-3">
        <For each={props.items} keyed={(item) => item.key}>
          {(item) => (
            <button
              type="button"
              aria-label={achievementName(item())}
              aria-pressed={shown()?.key === item().key ? 'true' : 'false'}
              class="rounded-xs"
              onPointerEnter={() => setChosen(item().key)}
              onFocus={() => setChosen(item().key)}
              onClick={() => setChosen(item().key)}
            >
              <AchievementIcon appId={props.appId} achievement={item()} />
            </button>
          )}
        </For>
      </div>
    </>
  )
}
