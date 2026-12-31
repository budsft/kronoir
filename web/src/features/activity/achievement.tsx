import { createSignal, Show } from 'solid-js'
import type { AchievementCard } from '~/api/types'
import { cn } from '~/lib/cn'
import { formatInstant } from '~/lib/dates'
import { tierOf } from './play-figures'

/** How rare it is, once it is unlocked. */
export const tierOfUnlocked = (achievement: AchievementCard) =>
  achievement.unlocked ? tierOf(achievement.rarity) : undefined

/** Whether it is unlocked, and only few players can say that. */
export const isSpecial = (achievement: AchievementCard) =>
  ['unique', 'elite'].includes(tierOfUnlocked(achievement) ?? '')

export const achievementName = (achievement: AchievementCard) =>
  achievement.secret ? 'Hidden achievement' : (achievement.title ?? achievement.key)

export const achievementText = (achievement: AchievementCard) =>
  achievement.secret ? 'Its details show once you unlock it.' : achievement.description

const percent = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })

export const exactShare = (share: number) => `${percent.format(share)}%`

export const rarityText = (achievement: AchievementCard) =>
  achievement.rarity === null ? null : `${exactShare(achievement.rarity)} of players have it`

export const unlockText = (achievement: AchievementCard) => {
  if (!achievement.unlocked) return 'Locked'
  return achievement.unlockedAt ? `Unlocked ${formatInstant(achievement.unlockedAt)}` : 'Unlocked'
}

/**
 * The picture of an achievement, or a plain mark when there is none. What few
 * players have shines or burns, which needs room around it. What is locked is
 * grey and lies behind glass. `--corner` is the radius of the picture.
 */
export function AchievementIcon(props: { appId: number; achievement: AchievementCard; class?: string }) {
  const source = () =>
    `/api/activity/${props.appId}/achievements/image?key=${encodeURIComponent(props.achievement.key)}`
  const [failed, setFailed] = createSignal<string | null>(null)
  const tier = () => tierOfUnlocked(props.achievement)
  const special = () => isSpecial(props.achievement)
  return (
    <span
      class={cn('achievement', props.class)}
      data-tier={tier()}
      data-locked={props.achievement.unlocked ? undefined : ''}
      // So that the lights of several do not run in step.
      style={{ '--ahead': special() ? `${props.achievement.rarity! * -1.7}s` : undefined }}
    >
      <Show when={special()}>
        <span class="achievement-aura" aria-hidden="true">
          <i />
        </span>
        <span class="achievement-edge" aria-hidden="true" />
      </Show>
      <span class="achievement-picture">
        <Show
          when={props.achievement.hasImage && failed() !== source()}
          fallback={
            <span class="flex size-full items-center justify-center bg-wash-strong text-faint">
              <Show when={props.achievement.unlocked}>
                <i class="icon-[lucide--trophy] size-1/3" aria-hidden="true" />
              </Show>
            </span>
          }
        >
          <img
            src={source()}
            alt=""
            loading="lazy"
            decoding="async"
            class="size-full object-cover"
            onError={() => setFailed(source())}
          />
        </Show>
        <Show when={special()}>
          <span class="achievement-gleam" aria-hidden="true" />
        </Show>
      </span>
      <Show when={tier() === 'elite'}>
        <span class="achievement-sparks" aria-hidden="true">
          <i />
        </span>
      </Show>
      <Show when={!props.achievement.unlocked}>
        <span class="achievement-lock" aria-hidden="true">
          <i class="icon-[lucide--lock-keyhole]" />
        </span>
      </Show>
    </span>
  )
}
