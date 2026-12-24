import { For } from 'solid-js'
import { cn } from '~/lib/cn'

export type IconOption<T extends string> = { value: T; label: string; icon: string }

/** One of a few ways to look at something, chosen by icon. */
export function IconChoice<T extends string>(props: {
  label: string
  value: T
  options: readonly IconOption<T>[]
  onChange: (value: T) => void
  class?: string
}) {
  return (
    <div role="group" aria-label={props.label} class={cn('flex', props.class)}>
      <For each={props.options}>
        {(option) => (
          <button
            type="button"
            aria-pressed={props.value === option.value ? 'true' : 'false'}
            aria-label={option.label}
            title={option.label}
            class="flex size-9 items-center justify-center border-b border-transparent text-faint transition-colors hover:text-foreground aria-pressed:border-foreground aria-pressed:text-foreground"
            onClick={() => props.onChange(option.value)}
          >
            <i class={[option.icon, 'size-4.5']} aria-hidden="true" />
          </button>
        )}
      </For>
    </div>
  )
}
