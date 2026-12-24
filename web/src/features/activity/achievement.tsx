import { createSignal, Show } from 'solid-js'
import type { AchievementCard } from '~/api/types'
import { formatInstant } from '~/lib/dates'

/** Unlocked by at most this share of players, in percent. */
const RARE = 10

export const isRare = (achievement: AchievementCard) =>
  achievement.unlocked && achievement.rarity !== null && achievement.rarity <= RARE

export const achievementName = (achievement: AchievementCard) =>
  achievement.secret ? 'Hidden achievement' : (achievement.title ?? achievement.key)

export const achievementText = (achievement: AchievementCard) =>
  achievement.secret ? 'Its details show once you unlock it.' : achievement.description

const percent = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })

export const rarityText = (achievement: AchievementCard) =>
  achievement.rarity === null ? null : `${percent.format(achievement.rarity)}% of players have it`

export const unlockText = (achievement: AchievementCard) => {
  if (!achievement.unlocked) return 'Locked'
  return achievement.unlockedAt ? `Unlocked ${formatInstant(achievement.unlockedAt)}` : 'Unlocked'
}

/** The picture of an achievement, or a plain mark when there is none. */
export function AchievementIcon(props: { appId: number; achievement: AchievementCard; class?: string }) {
  const [failed, setFailed] = createSignal(false)
  const source = () =>
    `/api/activity/${props.appId}/achievements/image?key=${encodeURIComponent(props.achievement.key)}`
  return (
    <span
      class={[
        'relative block aspect-square overflow-hidden rounded-xs bg-wash-strong',
        { 'outline-2 outline-offset-2 outline-foreground': isRare(props.achievement) },
        props.class,
      ]}
    >
      <Show
        when={props.achievement.hasImage && !failed()}
        fallback={
          <span class="flex size-full items-center justify-center text-faint">
            <i
              class={[
                props.achievement.unlocked ? 'icon-[lucide--trophy]' : 'icon-[lucide--lock-keyhole]',
                'size-1/3',
              ]}
              aria-hidden="true"
            />
          </span>
        }
      >
        <img
          src={source()}
          alt=""
          loading="lazy"
          decoding="async"
          class={['size-full object-cover', { 'opacity-45 grayscale': !props.achievement.unlocked }]}
          onError={() => setFailed(true)}
        />
      </Show>
    </span>
  )
}
