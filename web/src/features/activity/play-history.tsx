import { useQuery } from '@tanstack/solid-query'
import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js'
import { activityQuery } from '~/api/queries'
import type { GameActivity, PlayDay } from '~/api/types'
import { Async, Skeleton } from '~/components/shell/page'
import { Select } from '~/components/ui/select'
import { dateValue, formatDate, formatInstant, monthShort, today } from '~/lib/dates'
import { playtime } from '~/features/progress/labels'
import { levelOf, scaleOf, yearOf, yearsOf } from './play-days'

/** Play time of a game, day by day. */
export function PlayHistory(props: { appId: number }) {
  return (
    <Async problem="The play history could not be loaded" fallback={<Skeleton class="h-72" />}>
      <Loaded appId={props.appId} />
    </Async>
  )
}

function Loaded(props: { appId: number }) {
  const query = useQuery(() => activityQuery(props.appId))
  return <Show when={query.data}>{(activity) => <History activity={activity()} />}</Show>
}

export function Figure(props: { label: string; value: string; note?: string }) {
  return (
    <div>
      <dt class="text-[0.8125rem] text-muted">{props.label}</dt>
      <dd class="mt-1">
        <span class="display figures block text-3xl">{props.value}</span>
        <Show when={props.note}>
          <span class="mt-0.5 block text-xs text-muted">{props.note}</span>
        </Show>
      </dd>
    </div>
  )
}

const views = [
  { value: 'chart', label: 'Chart', icon: 'icon-[lucide--chart-column]' },
  { value: 'calendar', label: 'Calendar', icon: 'icon-[lucide--calendar-days]' },
  { value: 'table', label: 'Table', icon: 'icon-[lucide--table-2]' },
] as const

type View = (typeof views)[number]['value']

function History(props: { activity: GameActivity }) {
  const currentYear = Number(today().slice(0, 4))
  const [view, setView] = createSignal<View>('chart')
  const years = createMemo(() => yearsOf(props.activity.days, currentYear))
  const [year, setYear] = createSignal(() => Number(props.activity.days.at(-1)?.date.slice(0, 4) ?? currentYear))
  const days = createMemo(() => yearOf(props.activity.days, year()))
  const played = createMemo(() => days().filter((day) => day.sessions > 0))
  const [chosen, setChosen] = createSignal<string | null>(null)
  const shown = createMemo(() => days().find((day) => day.date === chosen()) ?? played().at(-1) ?? null)
  const total = createMemo(() => days().reduce((sum, day) => sum + day.seconds, 0))
  const lastPlayed = () => props.activity.summary.lastPlayedAt
  return (
    <>
      <dl class="flex flex-wrap gap-x-10 gap-y-5">
        <Figure label="Play time" value={playtime(props.activity.summary.playtimeSeconds)} />
        <Figure label="Sessions" value={props.activity.sessions.toLocaleString()} />
        <Figure label="Days played" value={props.activity.days.length.toLocaleString()} />
        <Show when={lastPlayed()}>{(at) => <Figure label="Last played" value={formatInstant(at())} />}</Show>
      </dl>
      <div class="mt-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <p class="figures min-h-10 text-sm" aria-live="polite">
          <Show
            when={shown()}
            fallback={<span class="text-muted">Not played in {year()}</span>}
          >
            {(day) => (
              <>
                <span class="font-medium">{playtime(day().seconds)}</span>{' '}
                <span class="text-muted">
                  in {day().sessions} {day().sessions === 1 ? 'session' : 'sessions'}
                </span>
                <span class="block text-muted">{formatDate(day().date)}</span>
              </>
            )}
          </Show>
        </p>
        <div class="flex items-center gap-2">
          <Select
            label="Year"
            class="figures h-9 w-24"
            value={String(year())}
            options={years().map((value) => ({ value: String(value), label: String(value) }))}
            onChange={(value) => {
              setYear(Number(value))
              setChosen(null)
            }}
          />
          <div role="group" aria-label="View" class="flex">
            <For each={views}>
              {(option) => (
                <button
                  type="button"
                  aria-pressed={view() === option.value ? 'true' : 'false'}
                  aria-label={option.label}
                  title={option.label}
                  class="flex size-9 items-center justify-center border-b border-transparent text-faint transition-colors hover:text-foreground aria-pressed:border-foreground aria-pressed:text-foreground"
                  onClick={() => setView(option.value)}
                >
                  <i class={[option.icon, 'size-4.5']} aria-hidden="true" />
                </button>
              )}
            </For>
          </div>
        </div>
      </div>
      <div class="mt-4">
        <Switch>
          <Match when={view() === 'chart'}>
            <Chart days={days()} shown={shown()?.date ?? null} onShow={setChosen} />
          </Match>
          <Match when={view() === 'calendar'}>
            <Calendar days={days()} shown={shown()?.date ?? null} onShow={setChosen} />
          </Match>
          <Match when={view() === 'table'}>
            <Table days={played()} />
          </Match>
        </Switch>
      </div>
      <p class="figures mt-3 text-[0.8125rem] text-muted">
        {playtime(total())} in {year()}, on {played().length} {played().length === 1 ? 'day' : 'days'}
      </p>
    </>
  )
}

type ViewProps = { days: readonly PlayDay[]; shown: string | null; onShow: (date: string) => void }

/** The next or previous day with play time, for the arrow keys. */
function step(props: ViewProps, event: KeyboardEvent) {
  const played = props.days.filter((day) => day.sessions > 0)
  const here = props.shown ?? ''
  const target = {
    ArrowRight: played.find((day) => day.date > here),
    ArrowLeft: played.findLast((day) => day.date < here),
    Home: played[0],
    End: played.at(-1),
  }[event.key]
  if (!target) return
  event.preventDefault()
  props.onShow(target.date)
}

const months = Array.from({ length: 12 }, (_, month) => month + 1)

const describe = (day: PlayDay | undefined) =>
  day ? `${formatDate(day.date)}, ${playtime(day.seconds)}` : 'No day chosen'

/** A bar for every day; pointing anywhere above one shows it. */
function Chart(props: ViewProps) {
  const hours = createMemo(() => scaleOf(props.days))
  const at = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    const box = event.currentTarget.getBoundingClientRect()
    const index = Math.floor(((event.clientX - box.left) / box.width) * props.days.length)
    return props.days[Math.min(props.days.length - 1, Math.max(0, index))]!
  }
  const index = createMemo(() => props.days.findIndex((day) => day.date === props.shown))
  return (
    <div class="grid grid-cols-[2.25rem_1fr] text-xs text-faint">
      <div class="figures relative h-40" aria-hidden="true">
        <span class="absolute right-2 top-0 -translate-y-1/2">{hours()} h</span>
        <span class="absolute right-2 top-1/2 -translate-y-1/2">{hours() / 2} h</span>
      </div>
      <div
        class="relative h-40 touch-pan-y"
        role="slider"
        tabindex="0"
        aria-label="Play time by day"
        aria-valuemin={1}
        aria-valuemax={props.days.length}
        aria-valuenow={index() + 1}
        aria-valuetext={describe(props.days[index()])}
        onPointerMove={(event) => props.onShow(at(event).date)}
        onPointerDown={(event) => props.onShow(at(event).date)}
        onKeyDown={(event) => step(props, event)}
      >
        <span class="absolute inset-x-0 top-0 border-t" />
        <span class="absolute inset-x-0 top-1/2 border-t" />
        <span class="absolute inset-x-0 bottom-0 border-t border-line-strong" />
        <For each={props.days}>
          {(day, position) => (
            <Show when={day.seconds > 0}>
              <span
                class={[
                  'absolute bottom-0 w-[max(2px,calc(100%/366-1px))] rounded-t-xs',
                  day.date === props.shown ? 'bg-foreground' : 'bg-foreground/45',
                ]}
                style={{
                  left: `${(position() / props.days.length) * 100}%`,
                  height: `max(2px, ${(day.seconds / 3600 / hours()) * 100}%)`,
                }}
              />
            </Show>
          )}
        </For>
      </div>
      <div class="col-start-2 mt-2 grid grid-cols-12" aria-hidden="true">
        <For each={months}>{(month) => <span class="truncate">{monthShort(month)}</span>}</For>
      </div>
    </div>
  )
}

const shades = ['bg-wash', 'bg-foreground/22', 'bg-foreground/42', 'bg-foreground/68', 'bg-foreground']

/** Weeks as columns; the more was played on a day, the stronger its square. */
function Calendar(props: ViewProps) {
  const hours = createMemo(() => scaleOf(props.days))
  // Monday first.
  const offset = createMemo(() => (new Date(dateValue(props.days[0]!.date)).getUTCDay() + 6) % 7)
  return (
    <div class="overflow-x-auto pb-1">
      <div class="min-w-[42rem]">
        <div class="mb-1.5 ml-9 grid grid-cols-12 text-xs text-faint" aria-hidden="true">
          <For each={months}>{(month) => <span>{monthShort(month)}</span>}</For>
        </div>
        <div class="flex gap-2">
          <div class="grid w-7 grid-rows-7 gap-[3px] text-[0.6875rem] leading-none text-faint" aria-hidden="true">
            <For each={['Mon', '', 'Wed', '', 'Fri', '', '']}>{(day) => <span class="self-center">{day}</span>}</For>
          </div>
          <div
            class="grid flex-1 auto-cols-fr grid-flow-col grid-rows-7 gap-[3px]"
            role="slider"
            tabindex="0"
            aria-label="Play time by day"
            aria-valuemin={1}
            aria-valuemax={props.days.length}
            aria-valuenow={props.days.findIndex((day) => day.date === props.shown) + 1}
            aria-valuetext={describe(props.days.find((day) => day.date === props.shown))}
            onKeyDown={(event) => step(props, event)}
          >
            <For each={props.days}>
              {(day, position) => (
                <span
                  class={[
                    'aspect-square rounded-xs',
                    shades[levelOf(day, hours())],
                    { 'outline-2 outline-offset-1 outline-foreground': day.date === props.shown },
                  ]}
                  style={position() === 0 ? { 'grid-row-start': offset() + 1 } : undefined}
                  onPointerEnter={() => props.onShow(day.date)}
                  onPointerDown={() => props.onShow(day.date)}
                />
              )}
            </For>
          </div>
        </div>
      </div>
    </div>
  )
}

function Table(props: { days: readonly PlayDay[] }) {
  return (
    <div class="max-h-80 overflow-y-auto border-y">
      <table class="figures w-full text-left text-sm">
        <thead class="sticky top-0 bg-background">
          <tr class="border-b text-muted">
            <th class="py-2 font-normal">Date</th>
            <th class="py-2 text-right font-normal">Play time</th>
            <th class="py-2 text-right font-normal">Sessions</th>
          </tr>
        </thead>
        <tbody class="divide-y">
          <For each={props.days.toReversed()}>
            {(day) => (
              <tr>
                <td class="py-2">{formatDate(day.date)}</td>
                <td class="py-2 text-right">{playtime(day.seconds)}</td>
                <td class="py-2 text-right">{day.sessions}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  )
}
