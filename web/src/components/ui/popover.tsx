import type { ComponentProps, JSX } from '@solidjs/web'
import * as Primitive from '@ui-sdk/solid/popover'
import { omit } from 'solid-js'
import { cn } from '~/lib/cn'

export const Popover = Primitive.Popover
export const PopoverTrigger = Primitive.PopoverTrigger
export const PopoverClose = Primitive.PopoverClose

export const floating =
  'z-50 rounded-md border bg-raised text-foreground shadow-float outline-none transition duration-150 ease-out data-starting-style:-translate-y-1 data-starting-style:opacity-0 data-ending-style:opacity-0'

type ContentProps = Omit<ComponentProps<typeof Primitive.PopoverContent>, 'class' | 'children'> & {
  class?: string
  children?: JSX.Element
}

export function PopoverContent(props: ContentProps) {
  const rest = omit(props, 'class', 'children')
  return (
    <Primitive.PopoverContent sideOffset={6} align="start" {...rest} class={cn(floating, props.class)}>
      {props.children}
    </Primitive.PopoverContent>
  )
}
