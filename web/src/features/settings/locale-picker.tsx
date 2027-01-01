import { useQuery } from '@tanstack/solid-query'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { localesQuery } from '~/api/queries'
import type { LocaleOption } from '~/api/types'
import { Async } from '~/components/shell/page'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/field'
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover'
import { Scroll } from '~/components/ui/scroll'

type Kind = 'countries' | 'languages'

/** Chooses countries or languages; none means any. */
export function LocalePicker(props: {
  kind: Kind
  value: readonly string[]
  onChange: (codes: string[]) => void
}) {
  return (
    <Async
      problem={`The ${props.kind} could not be loaded`}
      fallback={<p class="text-sm text-muted">Loading</p>}
    >
      <Picker {...props} />
    </Async>
  )
}

function Picker(props: { kind: Kind; value: readonly string[]; onChange: (codes: string[]) => void }) {
  const query = useQuery(() => localesQuery())
  const options = createMemo((): LocaleOption[] => query.data[props.kind])
  const [filter, setFilter] = createSignal('')
  const found = createMemo(() => {
    const text = filter().trim().toLowerCase()
    const matching = options().filter(
      (option) => option.label.toLowerCase().includes(text) || option.code.toLowerCase() === text,
    )
    // Chosen ones lead, so they are easy to take off again.
    return matching.sort(
      (a, b) => Number(props.value.includes(b.code)) - Number(props.value.includes(a.code)),
    )
  })
  const name = (code: string) => options().find((option) => option.code === code)?.label ?? code
  const toggle = (code: string) =>
    props.onChange(
      props.value.includes(code) ? props.value.filter((known) => known !== code) : [...props.value, code],
    )
  return (
    <div class="flex flex-wrap items-center gap-2 sm:justify-end">
      <For each={props.value}>
        {(code) => (
          <button
            type="button"
            class="inline-flex h-8 items-center gap-1.5 rounded-full bg-wash-strong pl-3.5 pr-2.5 text-[0.8125rem] hover:bg-primary hover:text-on-primary"
            aria-label={`Remove ${name(code)}`}
            onClick={() => toggle(code)}
          >
            {name(code)}
            <i class="icon-[lucide--x] size-3.5" aria-hidden="true" />
          </button>
        )}
      </For>
      <Popover onOpenChange={(open) => open && setFilter('')}>
        <PopoverTrigger
          render={(part) => (
            <Button {...part} variant="outline" size="sm">
              <Show
                when={props.value.length}
                fallback={`Any ${props.kind === 'countries' ? 'country' : 'language'}`}
              >
                Change
              </Show>
              <i class="icon-[lucide--chevron-down] size-3.5" aria-hidden="true" />
            </Button>
          )}
        />
        <PopoverContent align="end" class="w-72" aria-label={`Choose ${props.kind}`}>
          <div class="border-b p-2">
            <Input
              aria-label={`Find ${props.kind}`}
              placeholder={props.kind === 'countries' ? 'Find a country' : 'Find a language'}
              class="h-9 text-sm"
              value={filter()}
              onInput={(event) => setFilter(event.currentTarget.value)}
            />
          </div>
          <Scroll class="max-h-72" bar="mt-1 mb-(--radius-lg)">
            <ul class="p-1">
              <For each={found()} keyed={(option) => option.code}>
                {(option) => (
                  <li>
                    <label class="flex cursor-pointer items-center gap-3 rounded-full px-3 py-1.5 text-sm hover:bg-wash-strong has-focus-visible:bg-wash-strong">
                      <input
                        type="checkbox"
                        class="size-4 accent-foreground"
                        checked={props.value.includes(option().code)}
                        onChange={() => toggle(option().code)}
                      />
                      {option().label}
                    </label>
                  </li>
                )}
              </For>
            </ul>
          </Scroll>
        </PopoverContent>
      </Popover>
    </div>
  )
}
