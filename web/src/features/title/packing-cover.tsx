import { Show } from 'solid-js'
import type { TitleCard } from '~/api/types'
import { Cover } from '~/components/cover'
import { cn } from '~/lib/cn'

/** The cover of an opened title. Stashing packs it into an archive box for a moment. */
export function PackingCover(props: {
  card: Pick<TitleCard, 'imageUrl' | 'title' | 'tint'>
  packing: boolean
  onPacked: () => void
  class?: string
}) {
  return (
    <div
      class={cn('packing', props.class)}
      data-packing={props.packing ? 'true' : undefined}
      style={{ '--tint': props.card.tint ?? 'oklch(0.6 0.02 60)' }}
    >
      <Cover
        src={props.card.imageUrl}
        title={props.card.title}
        tint={props.card.tint}
        eager
        class="packing-cover w-full shadow-float"
      />
      <Show when={props.packing}>
        <span
          class="packing-box"
          aria-hidden="true"
          onAnimationEnd={(event) => event.target === event.currentTarget && props.onPacked()}
        >
          <span class="packing-front">
            <span class="packing-label">{props.card.title}</span>
          </span>
          <span class="packing-lid" />
        </span>
      </Show>
    </div>
  )
}
