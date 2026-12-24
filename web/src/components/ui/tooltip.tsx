import type { JSX } from '@solidjs/web'
import * as Primitive from '@ui-sdk/solid/tooltip'
import { cn } from '~/lib/cn'

/** Names an icon-only control on hover and focus. */
export function Tooltip(props: {
  text: string
  side?: 'top' | 'right' | 'bottom' | 'left'
  children: (trigger: Record<string, unknown>) => JSX.Element
}) {
  return (
    <Primitive.Tooltip>
      <Primitive.TooltipTrigger render={(part) => props.children(part as Record<string, unknown>)} />
      <Primitive.TooltipContent
        side={props.side ?? 'top'}
        sideOffset={8}
        class={cn(
          'pointer-events-none z-50 w-max max-w-xs rounded-xs bg-foreground px-2 py-1 text-xs font-medium text-background',
          'transition-opacity duration-100 data-starting-style:opacity-0 data-ending-style:opacity-0',
        )}
      >
        {props.text}
      </Primitive.TooltipContent>
    </Primitive.Tooltip>
  )
}
