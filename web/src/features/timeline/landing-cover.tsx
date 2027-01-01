import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import type { LandingLook } from '~/api/types'

/** What holds a cover on a timeline. `landing` points it out, in the look it names. */
export function LandingCover(props: {
  landing: LandingLook | null
  image: string | null
  class?: string
  ref?: (element: HTMLDivElement) => void
  children: JSX.Element
}) {
  return (
    <div
      ref={(element) => props.ref?.(element)}
      // Above its neighbours while it lands.
      class={['relative rounded-md lit', props.landing ? 'landing z-20' : 'z-10', props.class]}
      data-landing={props.landing ?? undefined}
      style={{
        '--landing-art': props.landing && props.image ? `url(${JSON.stringify(props.image)})` : undefined,
      }}
    >
      <Show when={props.landing}>
        <span class="landing-around" aria-hidden="true" />
      </Show>
      {props.children}
    </div>
  )
}
