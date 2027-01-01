import type { ComponentProps, JSX } from '@solidjs/web'
import * as Primitive from '@ui-sdk/solid/dialog'
import { omit, Show } from 'solid-js'
import { cn } from '~/lib/cn'
import { Button } from './button'

export const Dialog = Primitive.Dialog

type ContentProps = Omit<ComponentProps<typeof Primitive.DialogContent>, 'class' | 'children'> & {
  class?: string
  children?: JSX.Element
  /**
   * A centred window, a title unfolding from its cover, a panel on the right that
   * becomes a sheet on phones, or the whole screen.
   */
  variant?: 'window' | 'spread' | 'panel' | 'full'
  title: string
  description?: string
  /** Names the dialog for screen readers only, when the content shows its own title. */
  hideTitle?: boolean
}

const backdrop =
  'fixed inset-0 z-50 bg-black/45 backdrop-blur-sm transition-opacity duration-300 data-starting-style:opacity-0 data-ending-style:opacity-0 dark:bg-black/55'

const moving = 'transition duration-300 ease-out'

/** With corners that cut off what is in it. What can be too long goes into a `Scroll`. */
const sheet = 'flex flex-col overflow-hidden'

const shapes = {
  window: `${sheet} left-1/2 top-1/2 max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-xl border data-starting-style:scale-[0.96] data-starting-style:opacity-0 data-ending-style:scale-[0.98] data-ending-style:opacity-0 ${moving}`,
  /* Its size and movement are in features/title/spread.css. It draws its own
     surface, because a cover may reach over the edge. */
  spread: 'spread bg-transparent shadow-none',
  full: 'inset-0 h-dvh overflow-y-auto overscroll-contain bg-background',
  panel: `${sheet} inset-x-0 bottom-0 max-h-[92dvh] rounded-t-xl border-t data-starting-style:translate-y-full data-ending-style:translate-y-full sm:inset-x-auto sm:inset-y-3 sm:right-3 sm:max-h-none sm:w-[30rem] sm:rounded-xl sm:border sm:data-starting-style:translate-x-[calc(100%+1rem)] sm:data-starting-style:translate-y-0 sm:data-ending-style:translate-x-[calc(100%+1rem)] sm:data-ending-style:translate-y-0 ${moving}`,
}

export function DialogContent(props: ContentProps) {
  const rest = omit(props, 'class', 'children', 'variant', 'title', 'description', 'hideTitle')
  return (
    <>
      <Primitive.DialogBackdrop class={backdrop} />
      <Primitive.DialogContent
        {...rest}
        class={cn(
          'fixed z-50 bg-raised text-foreground shadow-float outline-none',
          shapes[props.variant ?? 'window'],
          props.class,
        )}
      >
        <Show
          when={!props.hideTitle}
          fallback={<Primitive.DialogTitle class="sr-only">{props.title}</Primitive.DialogTitle>}
        >
          <header class="flex items-start justify-between gap-6 px-6 pt-5">
            <div>
              <Primitive.DialogTitle class="display text-2xl">{props.title}</Primitive.DialogTitle>
              <Show when={props.description}>
                <Primitive.DialogDescription class="mt-2 max-w-prose text-sm text-muted">
                  {props.description}
                </Primitive.DialogDescription>
              </Show>
            </div>
            <CloseButton class="-mr-2 -mt-1" />
          </header>
        </Show>
        {props.children}
      </Primitive.DialogContent>
    </>
  )
}

export function CloseButton(props: { class?: string }) {
  return (
    <Primitive.DialogClose
      aria-label="Close"
      class={props.class}
      render={(part) => (
        <Button {...part} variant="ghost" size="icon">
          <i class="icon-[lucide--x] size-4.5" aria-hidden="true" />
        </Button>
      )}
    />
  )
}
