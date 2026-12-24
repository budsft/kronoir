import { createSignal, Show } from 'solid-js'
import { cn } from '~/lib/cn'

/**
 * A title's artwork at 2:3. Without an image, or if it fails to load, the
 * title itself is set on the cover's tint.
 */
export function Cover(props: {
  src: string | null
  title: string
  tint?: string | null
  /** Fades a cover that needs no more attention. */
  dimmed?: boolean
  eager?: boolean
  class?: string
}) {
  const [failed, setFailed] = createSignal<string | null>(null)
  return (
    <div
      class={cn('relative aspect-[2/3] overflow-hidden rounded-sm bg-wash-strong', props.class)}
      style={{ '--tint': props.tint ?? 'oklch(0.6 0 0)' }}
    >
      <Show
        when={props.src !== null && props.src !== failed() ? props.src : null}
        fallback={
          <span class="absolute inset-0 flex items-end bg-tint p-3">
            <span class="display line-clamp-4 text-xl leading-tight">{props.title}</span>
          </span>
        }
      >
        {(src) => (
          <img
            src={src()}
            alt=""
            loading={props.eager ? 'eager' : 'lazy'}
            decoding="async"
            onError={() => setFailed(src())}
            class={[
              'absolute inset-0 size-full object-cover transition-[filter,opacity] duration-300 ease-out',
              { 'opacity-35 saturate-[0.2]': props.dimmed ?? false },
            ]}
          />
        )}
      </Show>
    </div>
  )
}
