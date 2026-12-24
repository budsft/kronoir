import type { JSX } from '@solidjs/web'
import { cn } from '~/lib/cn'

/** A surface lit by a cover's own colour, fading into the page. */
export function Tinted(props: { tint: string | null; class?: string; children: JSX.Element }) {
  return (
    <div
      class={cn('bg-tint-fade', props.class)}
      style={{ '--tint': props.tint ?? 'oklch(0.6 0 0)' }}
    >
      {props.children}
    </div>
  )
}
