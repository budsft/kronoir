import type { JSX } from '@solidjs/web'
import { useRouterState } from '@tanstack/solid-router'
import { createEffect } from 'solid-js'

/** A `Link` in `RowTabs`. */
export const rowTab =
  'display block whitespace-nowrap rounded-sm py-2 text-[1.375rem] text-faint transition-colors hover:text-foreground aria-[current]:text-foreground sm:text-[1.625rem]'

/** The parts of a page, side by side in the top row. */
export function RowTabs(props: { label: string; children: JSX.Element }) {
  let nav!: HTMLElement
  const address = useRouterState({ select: (state) => state.location.href })
  // Where they do not fit they scroll sideways, with the current one in view.
  createEffect(address, () => {
    const current = nav.querySelector<HTMLElement>('[aria-current]')
    if (current) nav.scrollTo({ left: current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2 })
  })
  return (
    <nav
      ref={(element) => (nav = element)}
      aria-label={props.label}
      class="no-scrollbar relative flex min-w-0 gap-5 overflow-x-auto sm:gap-7"
    >
      {props.children}
    </nav>
  )
}
