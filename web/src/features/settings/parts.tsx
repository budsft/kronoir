import type { JSX } from '@solidjs/web'
import { createUniqueId, For, Show } from 'solid-js'

/** A topic: its name on the left, its settings on the right. */
export function Group(props: { title: string; description?: string; children: JSX.Element }) {
  const title = createUniqueId()
  return (
    <section
      aria-labelledby={title}
      class="grid gap-x-14 gap-y-5 border-t py-8 first-of-type:border-t-0 first-of-type:pt-0 lg:grid-cols-[15rem_1fr]"
    >
      <header>
        <h2 id={title} class="font-medium">
          {props.title}
        </h2>
        <Show when={props.description}>
          <p class="mt-1.5 text-sm text-muted">{props.description}</p>
        </Show>
      </header>
      <div class="min-w-0">{props.children}</div>
    </section>
  )
}

/** Settings under each other, with a line between them. */
export function Rows(props: { children: JSX.Element }) {
  return <div class="divide-y *:py-3.5 [&>:first-child]:pt-0 [&>:last-child]:pb-0">{props.children}</div>
}

/** One setting with its control at the end of the line. */
export function Row(props: { label: string; description?: string; children: JSX.Element }) {
  return (
    <div class="flex flex-wrap items-center justify-between gap-x-8 gap-y-2.5">
      <div class="min-w-40 flex-1">
        <p class="text-sm font-medium">{props.label}</p>
        <Show when={props.description}>
          <p class="mt-0.5 text-[0.8125rem] text-muted">{props.description}</p>
        </Show>
      </div>
      <div class="flex max-w-full items-center gap-2 max-sm:w-full sm:flex-wrap">{props.children}</div>
    </div>
  )
}

/** The width of a `Select` in a row; on phones they share the line. */
export const fieldWidth = 'w-40 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1'

export type ChoiceOption<T extends string> = { value: T; label: string; icon?: string }

/** One of a few options, all visible. */
export function Choice<T extends string>(props: {
  label: string
  value: T
  options: readonly ChoiceOption<T>[]
  onChange: (value: T) => void
  disabled?: boolean
}) {
  const name = createUniqueId()
  return (
    <fieldset
      class="flex w-fit gap-0.5 rounded-lg border border-line-strong p-[3px] max-sm:grid max-sm:w-full max-sm:auto-cols-fr max-sm:grid-flow-col"
      disabled={props.disabled}
    >
      <legend class="sr-only">{props.label}</legend>
      <For each={props.options}>
        {(option) => (
          <label class="relative inline-flex min-h-8 cursor-pointer items-center justify-center gap-2 rounded-2xl px-2 text-center text-[0.8125rem] leading-tight text-muted transition-colors sm:px-3.5 sm:text-sm hover:bg-wash hover:text-foreground has-checked:bg-primary has-checked:text-on-primary has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-highlight has-disabled:cursor-not-allowed has-disabled:opacity-45">
            <input
              type="radio"
              class="unseen-input"
              name={name}
              value={option.value}
              checked={props.value === option.value}
              onChange={() => props.onChange(option.value)}
            />
            <Show when={option.icon}>
              <i class={[option.icon, 'size-4 max-sm:hidden']} aria-hidden="true" />
            </Show>
            {option.label}
          </label>
        )}
      </For>
    </fieldset>
  )
}
