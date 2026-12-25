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
    <div
      role="group"
      aria-label={props.label}
      class={cn('flex w-fit gap-0.5 rounded-full bg-wash p-1', props.class)}
    >
      <For each={props.options}>
        {(option) => (
          <button
            type="button"
            aria-pressed={props.value === option.value ? 'true' : 'false'}
            aria-label={option.label}
            title={option.label}
            class="flex size-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-wash-strong hover:text-foreground aria-pressed:bg-primary aria-pressed:text-on-primary"
            onClick={() => props.onChange(option.value)}
          >
            <i class={[option.icon, 'size-4']} aria-hidden="true" />
          </button>
        )}
      </For>
    </div>
  )
}
