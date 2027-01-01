import { createMemo, createSignal, For, Show } from 'solid-js'
import type { GlassSettings, ProgressItem } from '~/api/types'
import { OnAirBadge } from '~/components/on-air'
import { openPeek } from '~/features/title/peek-state'
import { cardLabel, TimelineLink } from './cards'
import { Cracks, Gleam, Outcome } from './outcome'
import { playtime } from './labels'
import { glassOf } from './looks'
import { followPointer, straighten } from './pointer'
import { treatmentOf } from './treatment'

/** The rim is made of frames from the back, at -0.5, to the front, at 0.5. */
const rim = Array.from({ length: 33 }, (_, index) => index / 32 - 0.5)

/** The cover cast in a block of glass, which turns to face the pointer. */
export function GlassCard(props: {
  item: ProgressItem
  /** Shown instead of the shelf's own look, for previews. */
  look?: GlassSettings
}) {
  let front!: HTMLDivElement
  const [failed, setFailed] = createSignal<string | null>(null)
  const glass = () => props.look ?? glassOf(props.item.media)
  const image = () => (props.item.imageUrl === failed() ? null : props.item.imageUrl)
  const treatment = createMemo(() => treatmentOf(glass(), props.item.media, props.item.id))
  const Art = (art: { class?: string }) => (
    <Show when={image()} fallback={<span class={['glass-blank bg-tint', art.class]} />}>
      {(src) => (
        <img
          class={art.class}
          src={src()}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(src())}
        />
      )}
    </Show>
  )
  return (
    // The card stays where it is while the block in it moves, so that its
    // movement never changes what the pointer is over.
    <article
      class="glass group"
      data-treatment={treatment()}
      data-light={glass().highlight ? glass().highlightColor : undefined}
      data-dropped={props.item.status === 'dropped' ? '' : undefined}
      style={{ '--tint': props.item.tint ?? 'oklch(0.6 0 0)' }}
      onPointerMove={(event) =>
        followPointer(event, event.currentTarget.getBoundingClientRect(), event.currentTarget)
      }
      onPointerLeave={(event) => straighten(event.currentTarget)}
    >
      <span class="glass-light" aria-hidden="true" />
      <button
        type="button"
        class="absolute inset-0 outline-none"
        aria-label={`${props.item.title}, ${cardLabel(props.item)}`}
        onClick={() => openPeek(props.item, front)}
      />
      <div class="glass-pose">
        <div class="glass-block">
          <For each={rim}>
            {(layer) => <span class="glass-edge" style={{ '--layer': layer }} aria-hidden="true" />}
          </For>
          <span class="glass-back" aria-hidden="true" />
          <span class="glass-body glass-body-back" aria-hidden="true" />
          <span class="glass-body glass-body-middle" aria-hidden="true" />
          <span class="glass-body glass-body-near" aria-hidden="true" />
          <span class="glass-art" aria-hidden="true">
            <Art class="glass-diffuse" />
            <Art class="glass-sharp" />
          </span>
          <span class="glass-side glass-side-right" aria-hidden="true">
            <Art />
          </span>
          <span class="glass-side glass-side-left" aria-hidden="true">
            <Art />
          </span>
          <div ref={(element) => (front = element)} class="glass-front">
            <span class="glass-reflection" aria-hidden="true" />
            <div class="glass-text">
              <p class="flex items-center gap-2 text-[clamp(0.8125rem,4.2cqi,1.25rem)] text-white/85">
                <span class="truncate">{cardLabel(props.item)}</span>
                <Show when={props.item.activity}>
                  {(activity) => (
                    <span class="figures ml-auto shrink-0">{playtime(activity().playtimeSeconds)}</span>
                  )}
                </Show>
              </p>
              <h3 class="display mt-1 line-clamp-3 pr-9 text-[clamp(1.25rem,7cqi,2.5rem)] leading-[1.08]">
                {props.item.title}
              </h3>
            </div>
            <OnAirBadge item={props.item} class="right-[7cqi] top-[7cqi]" />
            <span class="glass-sheen" aria-hidden="true" />
            <TimelineLink
              item={props.item}
              class="pointer-events-auto absolute bottom-[4.6cqi] right-[4.6cqi] text-white opacity-0 transition-opacity hover:bg-white/20 hover:text-white focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
            />
          </div>
          <Show when={props.item.completedAt !== null}>
            <span class="glass-outcome">
              <Outcome item={props.item} />
              <Show when={props.item.status === 'dropped'} fallback={<Gleam />}>
                <Cracks item={props.item} height={83.3} />
              </Show>
            </span>
          </Show>
        </div>
      </div>
    </article>
  )
}
