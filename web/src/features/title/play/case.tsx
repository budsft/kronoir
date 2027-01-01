import { useQuery } from '@tanstack/solid-query'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { activityQuery } from '~/api/queries'
import type { AchievementCard, ActivitySummary } from '~/api/types'
import {
  AchievementIcon,
  achievementName,
  achievementText,
  tierOfUnlocked,
} from '~/features/activity/achievement'
import { useUnlocked } from '~/features/activity/play-parts'
import { createLingering, Share, Tiers } from '~/features/activity/rarity'
import { formatInstant } from '~/lib/dates'

/** The one that is described, and two rows of others. How many are shown depends on the room. */
const PLACES = 11

/**
 * The achievements of a game, below a line that says how many are unlocked and
 * how rare those are. The latest unlock has half of the case, and gives its
 * place to another one while that is looked at. What room is left goes to those
 * that are still locked.
 */
export function Case(props: { summary: ActivitySummary }) {
  const appId = () => props.summary.appId
  const query = useQuery(() => activityQuery(appId()))
  const unlocked = useUnlocked(appId)
  const items = createMemo(() => [...unlocked(), ...query.data.next].slice(0, PLACES))
  const [key, setKey] = createSignal<string | null>(null)
  const [lingering, linger] = createLingering()
  const look = (next: string | null) => {
    setKey(next)
    linger(next !== null)
  }
  const described = createMemo(() => items().find((item) => item.key === key()) ?? items()[0])
  const label = (item: AchievementCard) => {
    if (item.key === items()[0]?.key) return item.unlocked ? 'Latest unlock' : 'Up next'
    if (!item.unlocked) return 'Locked'
    return item.unlockedAt ? formatInstant(item.unlockedAt) : 'Unlocked'
  }
  return (
    <div class="play-case">
      <Tiers
        summary={props.summary}
        rarities={query.data.rarities}
        at={described() && tierOfUnlocked(described()!)}
      />
      <Show when={described()}>
        {(item) => (
          <div class="play-latest share-host" aria-live="polite" data-tier={tierOfUnlocked(item())}>
            <AchievementIcon appId={appId()} achievement={item()} class="[--corner:var(--radius-md)]" />
            <div class="min-w-0">
              <p class="achievement-label">{label(item())}</p>
              <p class="truncate font-semibold">{achievementName(item())}</p>
              <p class="play-latest-text" title={achievementText(item()) ?? undefined}>
                {achievementText(item())}
              </p>
            </div>
            <Show when={item().rarity !== null && item().key} keyed>
              <Share share={item().rarity!} exact={lingering()} />
            </Show>
          </div>
        )}
      </Show>
      <div class="play-pieces">
        <For each={items().slice(1)} keyed={(item) => item.key}>
          {(item) => (
            <button
              type="button"
              aria-label={achievementName(item())}
              class="achievement-piece"
              data-tier={tierOfUnlocked(item())}
              onPointerEnter={() => look(item().key)}
              // A tap leaves at once, and would never show anything.
              onPointerLeave={(event) => event.pointerType === 'mouse' && look(null)}
              onFocus={() => look(item().key)}
              onBlur={() => look(null)}
              onClick={() => look(item().key)}
            >
              <AchievementIcon appId={appId()} achievement={item()} />
            </button>
          )}
        </For>
      </div>
    </div>
  )
}
