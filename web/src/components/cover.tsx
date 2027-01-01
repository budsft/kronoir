import { Show } from 'solid-js'
import { cn } from '~/lib/cn'
import { createPicture } from '~/lib/picture'

/**
 * A title's artwork at 2:3, on the cover's tint until it is there. Without an
 * image, or while it fails to load, the title itself is set on that.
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
  const picture = createPicture(() => props.src)
  return (
    <div
      class={cn(
        'relative aspect-[2/3] overflow-hidden rounded-md',
        // A faded cover lets through what is behind it.
        props.dimmed ? 'bg-wash-strong' : 'bg-tint',
        props.class,
      )}
      style={{ '--tint': props.tint ?? 'oklch(0.6 0 0)' }}
    >
      <Show
        when={picture.shown()}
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
            onError={picture.failed}
            class={[
              'absolute inset-0 size-full object-cover',
              { 'opacity-40 saturate-[0.25]': props.dimmed ?? false },
            ]}
          />
        )}
      </Show>
    </div>
  )
}
