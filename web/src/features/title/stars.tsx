import { createUniqueId, For, Show } from 'solid-js'

const steps = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]

const Star = (props: { class: string }) => (
  <svg viewBox="0 0 24 24" class={['size-7', props.class]}>
    <path
      d="M12 3.2l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1-5.4-3-5.4 3 1.1-6.1L3.2 9.6l6.1-.8z"
      fill="currentColor"
      stroke="currentColor"
      stroke-width="2"
      stroke-linejoin="round"
    />
  </svg>
)

/** Five stars in half steps; read-only without `onChange`. */
export function Stars(props: { value: number; onChange?: (value: number) => void; class?: string }) {
  const name = createUniqueId()
  return (
    <div
      class={['relative inline-flex', props.class]}
      role={props.onChange ? 'radiogroup' : 'img'}
      aria-label={props.onChange ? 'Rating' : `${props.value} out of 5 stars`}
    >
      <For each={[1, 2, 3, 4, 5]}>
        {(star) => (
          <span class="relative block size-7" aria-hidden="true">
            <Star class="absolute inset-0 text-foreground/18" />
            <span
              class="absolute inset-y-0 left-0 overflow-hidden"
              style={{ width: `${Math.min(1, Math.max(0, props.value - star + 1)) * 100}%` }}
            >
              <Star class="text-watching" />
            </span>
          </span>
        )}
      </For>
      <Show when={props.onChange}>
        <span class="absolute inset-0 grid grid-cols-10">
          <For each={steps}>
            {(step) => (
              <label class="relative cursor-pointer rounded-xs has-focus-visible:outline-2 has-focus-visible:outline-highlight">
                <input
                  type="radio"
                  class="unseen-input"
                  name={name}
                  value={step}
                  checked={props.value === step}
                  aria-label={`${step} ${step === 1 ? 'star' : 'stars'}`}
                  // Pressing the chosen star again clears the rating.
                  onClick={() => props.onChange?.(props.value === step ? 0 : step)}
                />
              </label>
            )}
          </For>
        </span>
      </Show>
    </div>
  )
}
