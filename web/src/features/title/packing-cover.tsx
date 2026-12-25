import { Show } from 'solid-js'
import type { TitleCard } from '~/api/types'
import { Cover } from '~/components/cover'
import { cn } from '~/lib/cn'

/** The cover of an opened title. Stashing packs it into a box for a moment. */
export function PackingCover(props: {
  card: Pick<TitleCard, 'imageUrl' | 'title' | 'tint'>
  packing: boolean
  onPacked: () => void
  class?: string
}) {
  return (
    <div class={cn('packing', props.class)} data-packing={props.packing ? 'true' : undefined}>
      <Show when={props.packing}>
        <span class="packing-back" aria-hidden="true" />
      </Show>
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
          <span class="packing-flap packing-flap-left" />
          <span class="packing-flap packing-flap-right" />
          <span class="packing-front">
            <span class="packing-label">{props.card.title}</span>
          </span>
        </span>
      </Show>
    </div>
  )
}
