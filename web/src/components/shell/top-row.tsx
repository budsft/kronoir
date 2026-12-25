import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import type { Media } from '~/api/types'
import { mediaIcon, mediaLabel } from '~/lib/media'
import { pointAtViews } from './views-state'

/**
 * The one line above a page's content: beside the tab what is shown, at its end
 * the tools for it. They get a line of their own where they do not fit.
 */
export function TopRow(props: { media?: Media; children: JSX.Element; tools?: JSX.Element }) {
  return (
    <header class="flex flex-wrap items-center justify-end gap-x-6">
      <div class="yields mr-auto flex min-h-(--top) min-w-0 max-w-full items-center gap-4 pl-[calc(var(--tab)+1rem)] sm:gap-5 sm:pl-[calc(var(--tab)+1.5rem)]">
        <Show when={props.media}>
          {(media) => (
            <p
              class="pointer-events-auto flex h-9 shrink-0 items-center gap-2 border-r pr-4 text-sm text-muted sm:pr-5"
              onPointerEnter={(event) => pointAtViews(event, true)}
              onPointerLeave={(event) => pointAtViews(event, false)}
            >
              <i class={[mediaIcon[media()], 'size-4']} aria-hidden="true" />
              <span class="max-sm:sr-only">{mediaLabel[media()]}</span>
            </p>
          )}
        </Show>
        {props.children}
      </div>
      {props.tools}
    </header>
  )
}
