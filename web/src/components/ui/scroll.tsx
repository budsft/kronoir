import type { JSX } from '@solidjs/web'
import {
  ScrollArea,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from '@ui-sdk/solid/scroll-area'
import { cn } from '~/lib/cn'

/**
 * Scrolls what is in it, inside something with round corners. The browser's own
 * scrollbar is as high as its box and would reach over them. This one ends
 * before, and lies on the content instead of taking a strip of the surface. It
 * comes with the pointer and while something moves.
 *
 * `class` says where it stands, and `inner` how what scrolls is laid out.
 */
export function Scroll(props: { class?: string; inner?: string; bar?: string; children: JSX.Element }) {
  return (
    <ScrollArea class={cn('flex min-h-0 min-w-0 flex-col', props.class)}>
      <ScrollAreaViewport
        // So that a dialog can give it the focus, and the keys scroll it.
        tabindex={-1}
        data-scrolls
        class={cn('min-h-0 flex-auto overscroll-contain focus-visible:-outline-offset-2', props.inner)}
      >
        {props.children}
      </ScrollAreaViewport>
      <ScrollAreaScrollbar
        class={cn(
          'group/bar z-20 my-(--radius-xl) mr-1 w-2.5 opacity-0 transition-opacity duration-200 data-visible:opacity-100',
          props.bar,
        )}
      >
        <ScrollAreaThumb class="mx-auto w-1.5 rounded-full bg-foreground/25 transition-[width,background-color] duration-150 group-hover/bar:w-2 group-hover/bar:bg-foreground/45 data-dragging:bg-foreground/45" />
      </ScrollAreaScrollbar>
    </ScrollArea>
  )
}
