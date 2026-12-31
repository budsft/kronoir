import { createSignal, Show } from 'solid-js'
import type { AchievementCard } from '~/api/types'
import { cn } from '~/lib/cn'
import { formatInstant } from '~/lib/dates'
import { RARE } from './play-figures'

/** The few that hardly anybody has. */
const RAREST = 3

const hasAtMost = (achievement: AchievementCard, share: number) =>
  achievement.unlocked && achievement.rarity !== null && achievement.rarity <= share

export const isRare = (achievement: AchievementCard) => hasAtMost(achievement, RARE)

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
 * The picture of an achievement, or a plain mark when there is none. A rare one
 * has a golden edge, which needs room around it. `--corner` is its radius.
 */
export function AchievementIcon(props: { appId: number; achievement: AchievementCard; class?: string }) {
  const source = () =>
    `/api/activity/${props.appId}/achievements/image?key=${encodeURIComponent(props.achievement.key)}`
  const [failed, setFailed] = createSignal<string | null>(null)
  const rarest = () => hasAtMost(props.achievement, RAREST)
  return (
    <span
      class={cn(
        'relative isolate block aspect-square rounded-(--corner) [--corner:var(--radius-sm)]',
        props.class,
      )}
      // So that the lights of several do not run in step.
      style={{ '--ahead': isRare(props.achievement) ? `${props.achievement.rarity! * -1.7}s` : undefined }}
    >
      <Show when={isRare(props.achievement)}>
        <span class="rare" data-rarest={rarest() ? '' : undefined} aria-hidden="true">
          <Show when={rarest()}>
            <span class="rare-rays" />
          </Show>
          <span class="rare-plate" />
        </span>
      </Show>
      <span class="achievement-picture relative block size-full overflow-hidden rounded-[inherit] bg-raised">
        <Show
          when={props.achievement.hasImage && failed() !== source()}
          fallback={
            <span class="flex size-full items-center justify-center bg-wash-strong text-faint">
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
            onError={() => setFailed(source())}
          />
        </Show>
        <Show when={isRare(props.achievement)}>
          <span class="rare-gleam" aria-hidden="true" />
        </Show>
      </span>
      <Show when={rarest()}>
        <span class="rare-sparks" aria-hidden="true">
          <i />
        </span>
      </Show>
    </span>
  )
}
