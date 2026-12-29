import { createMemo, createSignal, For, Show } from 'solid-js'
import type { Category, Media, TitleCard } from '~/api/types'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/field'
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover'
import { SwitchRow } from '~/components/ui/switch'
import { skipAll } from '~/lib/library'
import { categoryLabel } from '~/lib/media'
import { changeSettings, settings } from '~/lib/session'
import { categoryTabs, type CategoryFilter } from './model'

export function CategoryTabs(props: {
  media: Media
  value: CategoryFilter
  /** Categories in which everything is settled. */
  complete: ReadonlySet<Category>
  onChange: (value: CategoryFilter) => void
}) {
  const options = createMemo(() => categoryTabs(settings().shelves[props.media]))
  return (
    <div
      role="group"
      aria-label="Category"
      class="no-scrollbar flex min-w-0 gap-0.5 overflow-x-auto rounded-full"
    >
      <For each={options()}>
        {(option) => (
          <button
            type="button"
            aria-pressed={props.value === option ? 'true' : 'false'}
            class="h-8 whitespace-nowrap rounded-full px-3.5 text-sm text-muted transition-colors hover:text-foreground aria-pressed:bg-wash-strong aria-pressed:text-foreground"
            onClick={() => props.onChange(option)}
          >
            {option === 'all' ? 'All' : categoryLabel[option]}
            <Show when={option !== 'all' && props.complete.has(option)}>
              <i
                class="icon-[lucide--check] ml-1 inline-block size-3.5 align-[-0.125em] text-finished"
                aria-hidden="true"
              />
              <span class="sr-only">, complete</span>
            </Show>
          </button>
        )}
      </For>
    </div>
  )
}

type FilterProps = {
  media: Media
  /** Titles of the period that are not started and that a filter hides. */
  hidden: readonly TitleCard[]
}

export function FilterMenu(props: FilterProps) {
  const timeline = () => settings().timeline
  const steam = () => props.media === 'game' && settings().shelves.game.categories.includes('steam')
  const active = createMemo(
    () =>
      Number(!timeline().showSkipped) +
      Number(!timeline().showDropped) +
      Number(steam() && timeline().steamMinimumEnabled),
  )
  const change = (timeline: Partial<ReturnType<typeof settings>['timeline']>) =>
    void changeSettings({ timeline })
  return (
    <Popover>
      <PopoverTrigger
        render={(part) => (
          <Button {...part} variant="ghost" size="sm">
            <i class="icon-[lucide--list-filter] size-4" aria-hidden="true" />
            <span class="snug:sr-only">Filter</span>
            <Show when={active() > 0}>
              <span class="figures text-foreground">{active()}</span>
            </Show>
          </Button>
        )}
      />
      <PopoverContent align="end" class="w-80 divide-y px-5 py-2" aria-label="Timeline filters">
        <SwitchRow
          label="Skipped titles"
          checked={timeline().showSkipped}
          onChange={(showSkipped) => change({ showSkipped })}
        />
        <SwitchRow
          label="Dropped titles"
          checked={timeline().showDropped}
          onChange={(showDropped) => change({ showDropped })}
        />
        <Show when={steam()}>
          <div>
            <SwitchRow
              label="Hide little-known Steam games"
              description="Games you have not started, once their review count is known."
              checked={timeline().steamMinimumEnabled}
              onChange={(steamMinimumEnabled) => change({ steamMinimumEnabled })}
            />
            <SteamMinimum
              value={timeline().steamMinimum}
              disabled={!timeline().steamMinimumEnabled}
              onChange={(steamMinimum) => change({ steamMinimum })}
            />
            <Show when={props.hidden.length > 0}>
              <p class="flex items-center justify-between gap-4 pb-3 text-sm text-muted">
                Not started and hidden this month
                <Button
                  variant="link"
                  size="bare"
                  class="font-normal"
                  onClick={() => void skipAll(props.media, props.hidden)}
                >
                  Skip {props.hidden.length}
                </Button>
              </p>
            </Show>
          </div>
        </Show>
      </PopoverContent>
    </Popover>
  )
}

function SteamMinimum(props: { value: number; disabled: boolean; onChange: (value: number) => void }) {
  const [draft, setDraft] = createSignal(() => String(props.value))
  const commit = () => {
    const value = Number(draft())
    if (draft() === '' || value === props.value) setDraft(String(props.value))
    else props.onChange(value)
  }
  return (
    <label class="flex items-center justify-between gap-4 pb-3 text-sm text-muted">
      At least this many reviews
      <Input
        class="figures h-8 w-20 px-3 text-right text-sm"
        inputmode="numeric"
        maxlength={5}
        disabled={props.disabled}
        value={draft()}
        onInput={(event) => {
          const digits = event.currentTarget.value.replace(/\D/g, '')
          event.currentTarget.value = digits
          setDraft(digits)
        }}
        onChange={commit}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
      />
    </label>
  )
}
