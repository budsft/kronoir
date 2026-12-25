import { useQuery } from '@tanstack/solid-query'
import { createMemo, createSignal, For, Loading, Show } from 'solid-js'
import { errorMessage, remove } from '~/api/client'
import { addedPeriodsQuery, queryClient, timelineYearQuery } from '~/api/queries'
import type { Media, PeriodState } from '~/api/types'
import { Button } from '~/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover'
import { today } from '~/lib/clock'
import { usesSeasons } from '~/lib/media'
import { notifyError } from '~/lib/notify'
import { periodCount, periodName, periodOf, type Period } from '~/lib/periods'

/** The period's name; pressing it chooses another season or month. */
export function PeriodPicker(props: { media: Media; period: Period; onSelect: (period: Period) => void }) {
  const [open, setOpen] = createSignal(false)
  const [year, setYear] = createSignal(() => props.period.year)
  const unit = () => (usesSeasons(props.media) ? 'season' : 'month')
  return (
    <Popover
      open={open()}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setYear(props.period.year)
      }}
    >
      <PopoverTrigger
        class="group flex min-w-0 items-center gap-2 rounded-md text-left"
        aria-label={`${periodName(props.media, props.period.period)} ${props.period.year}. Choose another ${unit()}`}
      >
        <h1 class="display whitespace-nowrap text-[clamp(1.625rem,6vw,2.5rem)] snug:text-[2.25rem]">
          {periodName(props.media, props.period.period)}{' '}
          <span class="figures italic text-muted">{props.period.year}</span>
        </h1>
        <i
          class="icon-[lucide--chevron-down] mt-1 size-5 shrink-0 text-faint transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      </PopoverTrigger>
      <PopoverContent class="w-[min(24rem,calc(100vw-2.5rem))] p-4" aria-label={`Choose a ${unit()}`}>
        <div class="flex items-center justify-between">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous year"
            disabled={year() <= 1970}
            onClick={() => setYear(year() - 1)}
          >
            <i class="icon-[lucide--chevron-left] size-4.5" aria-hidden="true" />
          </Button>
          <div class="text-center">
            <YearInput value={year()} onChange={setYear} />
            <Loading>
              <YearState media={props.media} year={year()} />
            </Loading>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next year"
            disabled={year() >= 2100}
            onClick={() => setYear(year() + 1)}
          >
            <i class="icon-[lucide--chevron-right] size-4.5" aria-hidden="true" />
          </Button>
        </div>
        <Loading fallback={<Choices {...props} year={year()} states={[]} onSelect={() => {}} />}>
          <LoadedChoices
            media={props.media}
            period={props.period}
            year={year()}
            onSelect={(period) => {
              setOpen(false)
              props.onSelect(period)
            }}
          />
        </Loading>
        <Loading>
          <AddedYears media={props.media} year={year()} onChoose={setYear} />
        </Loading>
      </PopoverContent>
    </Popover>
  )
}

function YearInput(props: { value: number; onChange: (year: number) => void }) {
  const [draft, setDraft] = createSignal(() => String(props.value))
  const commit = () => {
    const year = Number(draft())
    if (Number.isInteger(year) && year >= 1970 && year <= 2100) props.onChange(year)
    else setDraft(String(props.value))
  }
  return (
    <input
      aria-label="Year"
      inputmode="numeric"
      maxlength={4}
      value={draft()}
      onInput={(event) => setDraft(event.currentTarget.value)}
      onChange={commit}
      onKeyDown={(event) => event.key === 'Enter' && commit()}
      class="display figures w-28 rounded-sm bg-transparent text-center text-3xl"
    />
  )
}

/** The years with a season or month on the shelf, to go straight to them. */
function AddedYears(props: { media: Media; year: number; onChoose: (year: number) => void }) {
  const query = useQuery(() => addedPeriodsQuery(props.media))
  const years = createMemo(() => [...new Set(query.data.map((period) => period.year))])
  return (
    <Show when={years().length > 1}>
      <div
        role="group"
        aria-label="Years on your shelf"
        class="figures mt-3 flex max-h-24 flex-wrap gap-x-4 gap-y-1.5 overflow-y-auto border-t pt-3 text-sm"
      >
        <For each={years()}>
          {(year) => (
            <button
              type="button"
              aria-pressed={props.year === year ? 'true' : 'false'}
              class="text-muted transition-colors hover:text-foreground aria-pressed:text-foreground"
              onClick={() => props.onChoose(year)}
            >
              {year}
            </button>
          )}
        </For>
      </div>
    </Show>
  )
}

/** Whether every season or month of the year is settled. */
function YearState(props: { media: Media; year: number }) {
  const query = useQuery(() => timelineYearQuery(props.media, props.year))
  return (
    <Show when={query.data?.year === props.year && query.data.complete}>
      <p class="text-xs font-medium">Year complete</p>
    </Show>
  )
}

function LoadedChoices(props: {
  media: Media
  period: Period
  year: number
  onSelect: (period: Period) => void
}) {
  const query = useQuery(() => timelineYearQuery(props.media, props.year))
  return (
    <Choices
      {...props}
      states={query.data?.year === props.year ? query.data.periods : []}
      onSelect={props.onSelect}
    />
  )
}

function Choices(props: {
  media: Media
  period: Period
  year: number
  states: PeriodState[]
  onSelect: (period: Period) => void
}) {
  const now = createMemo(() => periodOf(props.media, today()))
  const numbers = createMemo(() => Array.from({ length: periodCount(props.media) }, (_, index) => index + 1))
  const unshelve = async (period: number) => {
    try {
      await remove(`/timeline/${props.media}/${props.year}/${period}`)
    } catch (error) {
      notifyError(errorMessage(error))
    }
    void queryClient.invalidateQueries({ queryKey: ['timeline-year', props.media] })
    void queryClient.invalidateQueries({ queryKey: ['timeline-added', props.media] })
  }
  return (
    <ul class={['mt-3 grid gap-px', usesSeasons(props.media) ? 'grid-cols-1' : 'grid-cols-2']}>
      <For each={numbers()}>
        {(number) => {
          const state = createMemo(() => props.states.find((entry) => entry.period === number))
          const selected = () => props.period.year === props.year && props.period.period === number
          const current = () => now().year === props.year && now().period === number
          return (
            <li class="group/period relative flex">
              <button
                type="button"
                aria-current={selected() ? 'true' : undefined}
                class={[
                  'group/choice flex min-w-0 flex-1 items-center justify-between gap-3 rounded-full px-4 py-2 text-left transition-colors hover:bg-wash-strong aria-[current]:bg-primary aria-[current]:text-on-primary',
                  { 'text-now aria-[current]:text-on-primary': current() },
                ]}
                onClick={() => props.onSelect({ year: props.year, period: number })}
              >
                <span class="truncate text-[0.9375rem]">{periodName(props.media, number)}</span>
                <span class="figures shrink-0 text-xs opacity-70">
                  <Show when={state()?.synced ? state() : null}>
                    {(known) => (
                      <Show
                        when={!known().complete}
                        fallback={
                          <i
                            class="icon-[lucide--circle-check] size-4 text-finished group-aria-[current]/choice:text-current"
                            title="Complete"
                          />
                        }
                      >
                        {known().settled}/{known().total}
                      </Show>
                    )}
                  </Show>
                </span>
              </button>
              <Show when={state()?.added && !selected()}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  class="absolute right-1 top-1 bg-raised opacity-0 focus-visible:opacity-100 group-hover/period:opacity-100 pointer-coarse:static pointer-coarse:self-center pointer-coarse:opacity-100"
                  aria-label={`Stop refreshing ${periodName(props.media, number)} ${props.year}`}
                  title="Take off the shelf. Your statuses stay."
                  onClick={() => void unshelve(number)}
                >
                  <i class="icon-[lucide--x] size-3.5" aria-hidden="true" />
                </Button>
              </Show>
            </li>
          )
        }}
      </For>
    </ul>
  )
}
