import { createMemo, createSignal, Show } from 'solid-js'
import type { GlassSettings, ProgressItem } from '~/api/types'
import { openPeek } from '~/features/title/peek-state'
import { cardLabel, OnAir, TimelineLink } from './cards'
import { playtime } from './labels'
import { glassOf } from './looks'
import { followPointer, straighten } from './pointer'
import { treatmentOf } from './treatment'

/** The cover cast in a block of glass, which turns to face the pointer. */
export function GlassCard(props: {
  item: ProgressItem
  /** Shown instead of the shelf's own look, for previews. */
  look?: GlassSettings
}) {
  const [failed, setFailed] = createSignal<string | null>(null)
  const glass = () => props.look ?? glassOf(props.item.media)
  const image = () => (props.item.imageUrl === failed() ? null : props.item.imageUrl)
  const treatment = createMemo(() => treatmentOf(glass(), props.item.media, props.item.id))
  const Art = (art: { class: string; watch?: boolean }) => (
    <Show when={image()} fallback={<span class={[art.class, 'bg-tint']} />}>
      {(src) => (
        <img
          class={art.class}
          src={src()}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => art.watch && setFailed(src())}
        />
      )}
    </Show>
  )
  return (
    <article
      class="glass group"
      data-treatment={treatment()}
      data-light={glass().highlight ? glass().highlightColor : undefined}
      style={{ '--tint': props.item.tint ?? 'oklch(0.6 0 0)' }}
      onPointerMove={(event) =>
        followPointer(event, event.currentTarget.getBoundingClientRect(), event.currentTarget)
      }
      onPointerLeave={(event) => straighten(event.currentTarget)}
    >
      <span class="glass-ground" aria-hidden="true" />
      <div class="glass-block">
        <span class="glass-pane glass-rear" aria-hidden="true" />
        <span class="glass-pane glass-side glass-left" aria-hidden="true">
          <Art class="glass-smear" />
        </span>
        <span class="glass-pane glass-side glass-right" aria-hidden="true">
          <Art class="glass-smear" />
        </span>
        <span class="glass-pane glass-lid" aria-hidden="true" />
        <span class="glass-pane glass-base" aria-hidden="true" />
        <span class="glass-well" aria-hidden="true">
          <Show when={treatment() === 'echo'}>
            <Art class="glass-art glass-echo glass-echo-far" />
            <Art class="glass-art glass-echo" />
          </Show>
          <Art class="glass-art" watch />
          <Show when={treatment() === 'optical'}>
            <Art class="glass-art glass-rim" />
          </Show>
        </span>
        <div class="glass-pane glass-front">
          <span class="glass-reflection" aria-hidden="true" />
          <div class="glass-engraving">
            <h3 class="display line-clamp-2 text-[1.375rem] leading-[1.08]">{props.item.title}</h3>
            <p class="mt-1.5 flex items-center gap-2 text-[0.8125rem] text-muted">
              <OnAir item={props.item} class="shrink-0" />
              <span class="truncate">{cardLabel(props.item)}</span>
              <Show when={props.item.activity}>
                {(activity) => (
                  <span class="figures ml-auto shrink-0 pointer-coarse:mr-9">
                    {playtime(activity().playtimeSeconds)}
                  </span>
                )}
              </Show>
            </p>
          </div>
        </div>
      </div>
      <button
        type="button"
        class="glass-open"
        aria-label={`${props.item.title}, ${cardLabel(props.item)}`}
        onClick={() => openPeek(props.item)}
      />
      <TimelineLink
        item={props.item}
        class="absolute bottom-10 right-10 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
      />
    </article>
  )
}
