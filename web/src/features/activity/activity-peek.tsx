import { useInfiniteQuery } from '@tanstack/solid-query'
import { createMemo, For, Loading, Show } from 'solid-js'
import { achievementsQuery } from '~/api/queries'
import type { ActivitySummary } from '~/api/types'
import { playtime } from '~/features/progress/labels'
import { formatInstant } from '~/lib/dates'
import { AchievementIcon, achievementName, achievementText } from './achievement'
import { Figure } from './play-history'

/** Play time and the latest achievements, for the side panel. */
export function ActivityPeek(props: { summary: ActivitySummary }) {
  return (
    <section aria-label="Your play time">
      <dl class="grid grid-cols-3 gap-4">
        <Figure label="Play time" value={playtime(props.summary.playtimeSeconds)} />
        <Figure
          label="Last played"
          value={props.summary.lastPlayedAt ? formatInstant(props.summary.lastPlayedAt, 'short') : 'Never'}
        />
        <Show when={props.summary.achievements > 0}>
          <Figure label="Achievements" value={`${props.summary.unlocked}/${props.summary.achievements}`} />
        </Show>
      </dl>
      <Show when={props.summary.unlocked > 0}>
        <Loading>
          <Latest appId={props.summary.appId} />
        </Loading>
      </Show>
    </section>
  )
}

function Latest(props: { appId: number }) {
  const query = useInfiniteQuery(() => achievementsQuery(props.appId, 'unlocked'))
  const items = createMemo(() => query.data.pages[0]?.items ?? [])
  return (
    <Show when={items()[0]}>
      {(latest) => (
        <>
          <div class="mt-5 flex items-center gap-4">
            <AchievementIcon appId={props.appId} achievement={latest()} class="w-14 shrink-0" />
            <div class="min-w-0">
              <p class="text-[0.8125rem] text-muted">Latest unlock</p>
              <p class="truncate font-medium">{achievementName(latest())}</p>
              <p class="truncate text-[0.8125rem] text-muted">{achievementText(latest())}</p>
            </div>
          </div>
          <Show when={items().length > 1}>
            <div class="mt-4 grid grid-cols-8 gap-2.5" aria-hidden="true">
              <For each={items().slice(1, 9)}>
                {(item) => <AchievementIcon appId={props.appId} achievement={item} />}
              </For>
            </div>
          </Show>
        </>
      )}
    </Show>
  )
}
