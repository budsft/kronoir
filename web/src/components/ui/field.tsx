import type { ComponentProps, JSX } from '@solidjs/web'
import { createUniqueId, omit, Show } from 'solid-js'
import { cn } from '~/lib/cn'

export const inputClass =
  'w-full rounded-sm border border-line-strong bg-transparent px-3 text-foreground transition-colors placeholder:text-faint hover:border-foreground/60 focus:border-foreground focus:outline-none disabled:opacity-45 aria-invalid:border-danger'

export function Input(props: Omit<ComponentProps<'input'>, 'class'> & { class?: string }) {
  return <input {...omit(props, 'class')} class={cn(inputClass, 'h-10 text-[0.9375rem]', props.class)} />
}

export function Textarea(props: Omit<ComponentProps<'textarea'>, 'class'> & { class?: string }) {
  return (
    <textarea
      {...omit(props, 'class')}
      class={cn(inputClass, 'resize-none py-2.5 text-[0.9375rem] leading-relaxed', props.class)}
    />
  )
}

/** A visible label tied to one control, with optional help or an error. */
export function Field(props: {
  label: string
  hint?: string
  error?: string
  class?: string
  children: (ids: { id: string; describedBy: string }) => JSX.Element
}) {
  const id = createUniqueId()
  return (
    <div class={props.class}>
      <label for={id} class="mb-1.5 block text-sm font-medium">
        {props.label}
      </label>
      {props.children({ id, describedBy: `${id}-note` })}
      <p
        id={`${id}-note`}
        class={['mt-1.5 text-[0.8125rem]', props.error ? 'text-danger' : 'text-muted']}
      >
        <Show when={props.error} fallback={props.hint}>
          {props.error}
        </Show>
      </p>
    </div>
  )
}
