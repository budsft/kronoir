import { useQuery } from '@tanstack/solid-query'
import { createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
import { activityQuery } from '~/api/queries'
import type { AchievementCard, ActivitySummary } from '~/api/types'
import { AchievementIcon, achievementName, achievementText } from '~/features/activity/achievement'
import { RARE, shadeOf, UNCOMMON, type Shade } from '~/features/activity/play-figures'
import { totalOf, useUnlocked } from '~/features/activity/play-parts'
import { formatInstant } from '~/lib/dates'
import { Share } from './share'

/** The one that is described, and two rows of others. How many are shown depends on the room. */
const PLACES = 11

/** Whoever looks at an achievement for as long as this wants to know more about it. */
const LINGER = 1000

const shades: { shade: Shade; means: string }[] = [
  { shade: 'rare', means: `At most ${RARE}% of players have them` },
  { shade: 'uncommon', means: `At most ${UNCOMMON}% of players have them` },
  { shade: 'common', means: `More than ${UNCOMMON}% of players have them` },
  { shade: 'unknown', means: 'Steam does not say how many players have them' },
]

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
  const [lingering, setLingering] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = (next: string | null) => {
    clearTimeout(timer)
    setKey(next)
    setLingering(false)
    if (next !== null) timer = setTimeout(() => setLingering(true), LINGER)
  }
  onCleanup(() => clearTimeout(timer))
  const described = createMemo(() => items().find((item) => item.key === key()) ?? items()[0])
  const shadeOfItem = (item: AchievementCard | undefined) =>
    item?.unlocked ? shadeOf(item.rarity) : undefined
  const label = (item: AchievementCard) => {
    if (item.key === items()[0]?.key) return item.unlocked ? 'Latest unlock' : 'Up next'
    if (!item.unlocked) return 'Locked'
    return item.unlockedAt ? formatInstant(item.unlockedAt) : 'Unlocked'
  }
  return (
    <div class="play-case">
      <Shades summary={props.summary} rarities={query.data.rarities} at={shadeOfItem(described())} />
      <Show when={described()}>
        {(item) => (
          <div class="play-latest" aria-live="polite" data-shade={shadeOfItem(item())}>
            <AchievementIcon appId={appId()} achievement={item()} class="[--corner:var(--radius-md)]" />
            <div class="min-w-0">
              <p class="play-latest-label">{label(item())}</p>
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
              class="play-piece"
              data-shade={shadeOfItem(item())}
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

/** What is unlocked, by how many players have it, and what is left. */
function Shades(props: { summary: ActivitySummary; rarities: (number | null)[]; at: Shade | undefined }) {
  const total = () => totalOf(props.summary)
  const left = () => total() - props.summary.unlocked
  const parts = createMemo(() => {
    const found = props.rarities.map(shadeOf)
    const counted = shades.map((one) => ({
      ...one,
      count: found.filter((shade) => shade === one.shade).length,
    }))
    return counted.filter(({ count }) => count > 0)
  })
  const name = (shade: Shade) => {
    if (shade !== 'unknown') return shade
    return parts().length > 1 ? 'more' : 'unlocked'
  }
  return (
    <div class="play-progress">
      <div
        class="play-shades"
        role="progressbar"
        aria-label="Achievements unlocked"
        aria-valuemin={0}
        aria-valuemax={total()}
        aria-valuenow={props.summary.unlocked}
      >
        <For each={parts()} keyed={({ shade }) => shade}>
          {(part) => <i data-shade={part().shade} style={{ 'flex-grow': String(part().count) }} />}
        </For>
        <Show when={left() > 0}>
          <i style={{ 'flex-grow': String(left()) }} />
        </Show>
      </div>
      <p class="play-key figures">
        <For each={parts()} keyed={({ shade }) => shade}>
          {(part) => (
            <span
              data-shade={part().shade}
              data-on={props.at === part().shade ? '' : undefined}
              title={part().means}
            >
              {part().count} {name(part().shade)}
            </span>
          )}
        </For>
        <span>{left() > 0 ? `${left()} to go` : 'All unlocked'}</span>
      </p>
    </div>
  )
}
