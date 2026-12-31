import { useQuery } from '@tanstack/solid-query'
import { createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
import { activityQuery } from '~/api/queries'
import type { AchievementCard, ActivitySummary } from '~/api/types'
import {
  AchievementIcon,
  achievementName,
  achievementText,
  tierOfUnlocked,
} from '~/features/activity/achievement'
import { tierOf, TIERS, type Tier } from '~/features/activity/play-figures'
import { totalOf, useUnlocked } from '~/features/activity/play-parts'
import { formatInstant } from '~/lib/dates'
import { Share } from './share'

/** The one that is described, and two rows of others. How many are shown depends on the room. */
const PLACES = 11

/** Whoever looks at an achievement for as long as this wants to know more about it. */
const LINGER = 1000

const tiers: { tier: keyof typeof TIERS; name: string }[] = [
  { tier: 'unique', name: 'uniQ' },
  { tier: 'elite', name: 'elite' },
  { tier: 'rare', name: 'rare' },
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
          <div class="play-latest" aria-live="polite" data-tier={tierOfUnlocked(item())}>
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

/**
 * How much is unlocked, with a colour for each kind of rare. Only those have a
 * name beside it: what most players have speaks for itself, and how many are
 * left is said by the figures above.
 */
function Tiers(props: { summary: ActivitySummary; rarities: (number | null)[]; at: Tier | undefined }) {
  const total = () => totalOf(props.summary)
  const left = () => total() - props.summary.unlocked
  const found = createMemo(() => props.rarities.map(tierOf))
  const countOf = (tier: Tier) => found().filter((one) => one === tier).length
  const named = createMemo(() => tiers.filter(({ tier }) => countOf(tier) > 0))
  return (
    <div class="play-progress">
      <div
        class="play-tiers"
        role="progressbar"
        aria-label="Achievements unlocked"
        aria-valuemin={0}
        aria-valuemax={total()}
        aria-valuenow={props.summary.unlocked}
      >
        <For each={named()}>
          {({ tier }) => <i data-tier={tier} style={{ 'flex-grow': String(countOf(tier)) }} />}
        </For>
        <Show when={countOf('common') > 0}>
          <i data-tier="common" style={{ 'flex-grow': String(countOf('common')) }} />
        </Show>
        <Show when={left() > 0}>
          <i style={{ 'flex-grow': String(left()) }} />
        </Show>
      </div>
      <Show when={named().length > 0}>
        <p class="play-key figures">
          <For each={named()}>
            {({ tier, name }) => (
              <span
                data-tier={tier}
                data-on={props.at === tier ? '' : undefined}
                title={`Fewer than ${TIERS[tier]}% of players have them`}
              >
                {countOf(tier)} {name}
              </span>
            )}
          </For>
        </p>
      </Show>
    </div>
  )
}
