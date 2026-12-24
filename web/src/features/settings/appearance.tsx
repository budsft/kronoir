import { For } from 'solid-js'
import type { Theme } from '~/api/types'
import { changeSettings, settings } from '~/lib/session'
import { Group } from './parts'

const themes: readonly { value: Theme; label: string; description: string }[] = [
  {
    value: 'system',
    label: 'Follow the system',
    description: 'Dark at night, if your device is set up that way.',
  },
  { value: 'noir', label: 'Dark', description: 'Bone on ink.' },
  { value: 'black', label: 'True black', description: 'For OLED screens and dark rooms.' },
  { value: 'paper', label: 'Light', description: 'Ink on paper.' },
]

export function Appearance() {
  return (
    <Group title="Theme" description="Covers bring the colour, so the pages themselves stay plain.">
      <fieldset class="grid grid-cols-2 gap-x-5 gap-y-7 lg:grid-cols-4">
        <legend class="sr-only">Theme</legend>
        <For each={themes}>
          {(theme) => (
            <label class="relative cursor-pointer">
              <input
                type="radio"
                name="theme"
                class="peer unseen-input"
                value={theme.value}
                checked={settings().theme === theme.value}
                onChange={() => void changeSettings({ theme: theme.value })}
              />
              <span class="block rounded-sm outline-offset-3 outline-foreground peer-checked:outline-2 peer-focus-visible:outline-4">
                <Sample theme={theme.value} />
              </span>
              <span class="mt-3 block text-sm font-medium">{theme.label}</span>
              <span class="block text-[0.8125rem] text-muted">{theme.description}</span>
            </label>
          )}
        </For>
      </fieldset>
    </Group>
  )
}

/** A date in the theme's own colours. Following the system shows both. */
function Sample(props: { theme: Theme }) {
  return (
    <span class="relative flex aspect-[4/3] overflow-hidden rounded-sm border" aria-hidden="true">
      {props.theme === 'system' ? (
        <>
          <Swatch theme="paper" />
          <Swatch theme="noir" />
        </>
      ) : (
        <Swatch theme={props.theme} />
      )}
    </span>
  )
}

const Swatch = (props: { theme: Exclude<Theme, 'system'> }) => (
  <span
    data-theme={props.theme}
    class="flex flex-1 flex-col justify-end gap-2 bg-background p-4 text-foreground"
  >
    <span class="display figures text-5xl text-now">24</span>
    <span class="flex gap-1.5">
      <span class="h-1.5 w-8 bg-foreground" />
      <span class="h-1.5 w-5 bg-foreground/30" />
    </span>
  </span>
)
