import { Show } from 'solid-js'
import type { ProgressItem } from '~/api/types'

/** Shows that a title is on the air today, as a light beside its text. */
export function OnAir(props: { item: ProgressItem; class?: string }) {
  return (
    <Show when={props.item.airsToday}>
      {/* Every title has a beat of its own, or a page of them would blink as one. */}
      <span class={['on-air', props.class]} style={{ '--beat': `${(props.item.id % 9) * -0.29}s` }}>
        <span class="on-air-core" aria-hidden="true" />
        <span class="sr-only">Airs today</span>
      </span>
    </Show>
  )
}

/** The same light in the corner of a cover. */
export function OnAirBadge(props: { item: ProgressItem; class?: string }) {
  return (
    <Show when={props.item.airsToday}>
      <span class={['on-air-badge', props.class]}>
        <OnAir item={props.item} />
      </span>
    </Show>
  )
}
