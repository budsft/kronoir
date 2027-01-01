import { useQuery } from '@tanstack/solid-query'
import { useNavigate } from '@tanstack/solid-router'
import { Portal } from '@solidjs/web'
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
} from 'solid-js'
import { errorMessage, post, put } from '~/api/client'
import { queryClient, timelineQuery } from '~/api/queries'
import type { Media, TimelinePage as TimelineData } from '~/api/types'
import { Async, Empty, Page, Skeleton } from '~/components/shell/page'
import { TopRow } from '~/components/shell/top-row'
import { Button } from '~/components/ui/button'
import { edgeButton, outOfSight } from '~/components/ui/edge-button'
import { now, today } from '~/lib/clock'
import { since } from '~/lib/dates'
import { usesSeasons } from '~/lib/media'
import { createNearness } from '~/lib/nearness'
import { notifyError } from '~/lib/notify'
import { periodName, periodSlug, shiftPeriod, type Period } from '~/lib/periods'
import { settings } from '~/lib/session'
import { dayGrid, dayId, DaySection } from './day-section'
import { DayStrip } from './day-strip'
import { CategoryTabs, FilterMenu } from './filters'
import { lastCategory, rememberCategory, rememberPlace } from './memory'
import { landAround, LANDING_TIME, travelTo } from './landing'
import {
  completeCategories,
  groupDays,
  isListed,
  nearestDay,
  shownCategory,
  type CategoryFilter,
} from './model'
import { PeriodPicker } from './period-picker'
import { TimeMap } from './time-map'

/** How far below the top of the window a day counts as being read. */
const READING_LINE = 160

export function TimelinePage(props: { media: Media; period: Period; date?: string; title?: number }) {
  const navigate = useNavigate()
  const open = (period: Period) =>
    void navigate({
      to: '/$media/timeline/$year/$period',
      params: {
        media: props.media,
        year: String(period.year),
        period: periodSlug(props.media, period.period),
      },
    })
  // Opening a period puts it on the shelf, so jobs keep it current.
  const opened = createMemo(
    () => ({ media: props.media, year: props.period.year, period: props.period.period }),
    { equals: (a, b) => a.media === b.media && a.year === b.year && a.period === b.period },
  )
  createEffect(opened, ({ media, year, period }) => {
    rememberPlace(media, { year, period })
    void put(`/timeline/${media}/${year}/${period}`)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['timeline-year', media] })
        void queryClient.invalidateQueries({ queryKey: ['timeline-added', media] })
      })
      .catch(() => undefined)
  })

  // The tools stand in the top row, but only the loaded timeline knows them.
  const tools = document.createElement('div')
  tools.className = 'contents'
  return (
    <Page>
      <TopRow
        media={props.media}
        tools={
          <div class="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-2 pb-3 max-sm:w-full xl:pb-0 snug:gap-x-2">
            <Steps media={props.media} period={props.period} onSelect={open} class="mr-auto sm:hidden" />
            {tools}
          </div>
        }
      >
        <PeriodPicker media={props.media} period={props.period} onSelect={open} />
        <Steps media={props.media} period={props.period} onSelect={open} class="max-sm:hidden" />
      </TopRow>
      <Async problem="This timeline could not be loaded" fallback={<TimelineSkeleton />}>
        <LoadedTimeline {...props} tools={tools} />
      </Async>
    </Page>
  )
}

/** To the season or month before and after. */
function Steps(props: { media: Media; period: Period; onSelect: (period: Period) => void; class: string }) {
  const steps = [
    { by: -1, icon: 'icon-[lucide--arrow-left]' },
    { by: 1, icon: 'icon-[lucide--arrow-right]' },
  ]
  return (
    <div class={['flex shrink-0', props.class]}>
      <For each={steps}>
        {(step) => {
          const target = createMemo(() => shiftPeriod(props.media, props.period, step.by))
          const name = () => `${periodName(props.media, target().period)} ${target().year}`
          return (
            <Button
              variant="ghost"
              size="icon"
              aria-label={name()}
              title={name()}
              onClick={() => props.onSelect(target())}
            >
              <i class={[step.icon, 'size-5']} aria-hidden="true" />
            </Button>
          )
        }}
      </For>
    </div>
  )
}

type LoadedProps = { period: Period; date?: string; title?: number; tools: HTMLElement }

function LoadedTimeline(props: LoadedProps & { media: Media }) {
  const query = useQuery(() => timelineQuery(props.media, props.period.year, props.period.period))
  return (
    <Show when={query.data}>
      {(page) => (
        <Timeline
          page={page()}
          period={props.period}
          date={props.date}
          title={props.title}
          tools={props.tools}
        />
      )}
    </Show>
  )
}

function Timeline(props: LoadedProps & { page: TimelineData }) {
  const navigate = useNavigate()
  const [category, setCategory] = createSignal<CategoryFilter>(() => lastCategory(props.page.media))
  // A category can be switched off in settings while it is selected.
  const shown = createMemo(() => shownCategory(category(), settings().shelves[props.page.media]))
  const days = createMemo(() => groupDays(props.page, shown(), settings().timeline))
  const listed = createMemo(() => days().filter(isListed))
  const totals = createMemo(() => ({
    total: days().reduce((sum, day) => sum + day.total, 0),
    settled: days().reduce((sum, day) => sum + day.settled, 0),
  }))
  const [reading, setReading] = createSignal<string | null>(null)

  const readingDate = () => {
    const sections = document.querySelectorAll<HTMLElement>('[data-day]')
    let current: string | null = null
    for (const section of sections) {
      if (section.getBoundingClientRect().top > READING_LINE) break
      current = section.dataset.day ?? null
    }
    return current ?? sections[0]?.dataset.day ?? null
  }

  const moveTo = (date: string, settle: boolean) => {
    const day = nearestDay(listed(), date)
    if (!day) return
    document.getElementById(dayId(day.date))?.scrollIntoView({
      behavior: settle ? 'smooth' : 'instant',
      block: 'start',
    })
  }

  let frame = 0
  const follow = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => setReading(readingDate()))
  }
  // Other titles move the days as much as scrolling does.
  createEffect(listed, follow)
  onSettled(() => {
    addEventListener('scroll', follow, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('scroll', follow)
    }
  })
  createEffect(
    () => {
      const { media, startsOn, endsOn } = props.page
      const { year, period } = props.period
      const date = reading()
      return { media, year, period, date: date && date >= startsOn && date < endsOn ? date : null }
    },
    ({ media, year, period, date }) => {
      // On the way to another page the router scrolls up while this one is
      // still there.
      const leaving = !location.pathname.startsWith(`/${media}/timeline/`)
      if (date && !leaving) rememberPlace(media, { year, period }, date)
    },
  )

  // Arriving from elsewhere goes to a day, or to a title on it, which is
  // pointed out for a moment. The address then forgets about both, so that
  // coming back restores the place that was read.
  const [highlighted, setHighlighted] = createSignal<number | null>(null)
  let pointing: ReturnType<typeof setTimeout> | undefined
  let clear = () => {}
  const settle = () => {
    clearTimeout(pointing)
    clear()
    clear = () => {}
  }
  onCleanup(settle)
  const pointOut = async (title: number) => {
    const find = () => document.querySelector<HTMLElement>(`[data-title="${title}"]`)
    await travelTo(find()!)
    // The page may have been read again on the way, or left.
    const card = find()
    if (!card) return
    settle()
    setHighlighted(title)
    clear = landAround(card, settings().layout.landing)
    pointing = setTimeout(() => {
      settle()
      setHighlighted(null)
    }, LANDING_TIME)
  }
  createEffect(
    () => {
      const { date, title } = props
      const onScreen = listed().some((day) => day.items.some((item) => item.id === title))
      const hidden = onScreen ? undefined : props.page.items.find((item) => item.id === title)
      const ready = listed().length > 0 || hidden !== undefined
      return { date, title, ready, elsewhere: hidden?.category }
    },
    ({ date, title, ready, elsewhere }) => {
      if (!date || !ready) return
      if (elsewhere) setCategory(elsewhere)
      const arrival = requestAnimationFrame(() => {
        const card = title ? document.querySelector(`[data-title="${title}"]`) : null
        if (title && card) void pointOut(title)
        else moveTo(date, false)
        void navigate({ to: '.', search: {}, replace: true, resetScroll: false })
      })
      return () => cancelAnimationFrame(arrival)
    },
  )
  const [mapOpen, setMapOpen] = createSignal(false)
  const complete = createMemo(() => completeCategories(props.page))

  const containsToday = createMemo(() => {
    const date = today()
    return date >= props.page.startsOn && date < props.page.endsOn
  })

  return (
    <>
      <Portal mount={props.tools}>
        <CategoryTabs
          media={props.page.media}
          value={shown()}
          complete={complete()}
          onChange={(next) => {
            setCategory(next)
            rememberCategory(props.page.media, next)
          }}
        />
        <Totals {...totals()} />
        <div class="flex items-center">
          <Show when={containsToday() && listed().length > 0}>
            <Button variant="ghost" size="sm" onClick={() => moveTo(today(), true)}>
              <span>
                <span class="snug:sr-only">Go to </span>
                <span class="snug:capitalize">today</span>
              </span>
            </Button>
          </Show>
          <RefreshButton page={props.page} />
          <FilterMenu media={props.page.media} hidden={days().flatMap((day) => day.hidden)} />
        </div>
      </Portal>
      <Show when={listed().length > 0}>
        <DayStrip
          startsOn={props.page.startsOn}
          endsOn={props.page.endsOn}
          days={days()}
          date={reading()}
          onMove={moveTo}
        />
        <MapButton onPress={() => setMapOpen(true)} />
      </Show>
      <TimeMap
        open={mapOpen()}
        media={props.page.media}
        period={props.period}
        startsOn={props.page.startsOn}
        endsOn={props.page.endsOn}
        days={listed()}
        date={reading()}
        onChoose={(date) => {
          setMapOpen(false)
          // The page can only scroll once the dialog has let go of it.
          setTimeout(() => moveTo(date, true), 60)
        }}
        onClose={() => setMapOpen(false)}
      />
      <Show when={props.page.error}>
        <p
          role="alert"
          class="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border px-5 py-3 text-sm"
        >
          <span class="text-danger">This timeline could not be updated.</span>
          <span class="text-muted">{props.page.error}.</span>
        </p>
      </Show>
      <Show when={listed().length > 0} fallback={<NothingToShow page={props.page} hidden={totals().total} />}>
        <For each={listed()} keyed={(day) => day.date}>
          {(day, index) => (
            <DaySection
              day={day()}
              media={props.page.media}
              first={index() < 2}
              highlighted={highlighted()}
            />
          )}
        </For>
      </Show>
    </>
  )
}

/** How much of the period is settled, in words and as a ring. */
function Totals(props: { total: number; settled: number }) {
  const complete = () => props.total > 0 && props.settled === props.total
  const share = () => (props.total === 0 ? 0 : (props.settled / props.total) * 100)
  return (
    <p class="figures flex items-center gap-2 whitespace-nowrap text-sm text-muted">
      <Show
        when={!complete()}
        fallback={
          <>
            <i class="icon-[lucide--circle-check] size-4 text-finished" aria-hidden="true" />
            Complete. All {props.total} settled.
          </>
        }
      >
        <span
          class="size-4 rounded-full mask-[radial-gradient(farthest-side,transparent_calc(100%-3px),black_calc(100%-3px))]"
          style={{
            background: `conic-gradient(var(--finished) ${share()}%, var(--line-strong) 0)`,
          }}
          aria-hidden="true"
        />
        <span>
          {props.settled}
          <span class="snug:sr-only"> of </span>
          <span class="hidden snug:inline" aria-hidden="true">
            /
          </span>
          {props.total}
          <span class="snug:sr-only"> settled</span>
        </span>
      </Show>
    </p>
  )
}

/** Opens the time map from the lower right corner. */
function MapButton(props: { onPress: () => void }) {
  const near = createNearness((x, y) => x > innerWidth - 220 && y > innerHeight - 200)
  return (
    <button
      type="button"
      class={[
        edgeButton,
        'fixed bottom-4 right-4 z-30 pointer-coarse:bottom-[calc(4.75rem+env(safe-area-inset-bottom))] pointer-coarse:right-1',
        !near() && `translate-y-6 pointer-coarse:translate-none ${outOfSight}`,
      ]}
      aria-label="Time map"
      title="Time map"
      onClick={() => props.onPress()}
    >
      <i class="icon-[lucide--clock] size-5" aria-hidden="true" />
    </button>
  )
}

function NothingToShow(props: { page: TimelineData; hidden: number }) {
  const unit = () => (usesSeasons(props.page.media) ? 'season' : 'month')
  return (
    <Switch
      fallback={
        <Empty
          title={`A quiet ${unit()}`}
          message={`No ${usesSeasons(props.page.media) ? 'premieres' : 'releases'} are listed for this ${unit()}.`}
        />
      }
    >
      <Match when={props.hidden > 0}>
        <Empty
          title="Everything here is hidden"
          message={`Your filters hide every title of this ${unit()}.`}
        />
      </Match>
      <Match when={props.page.syncing}>
        <Covers label={`Reading this ${unit()} for the first time`} />
      </Match>
      <Match when={props.page.error}>
        <Empty
          title={`This ${unit()} is still empty`}
          message="It fills up as soon as its source can be read."
        >
          <Button variant="outline" onClick={() => void refresh(props.page)}>
            Try again
          </Button>
        </Empty>
      </Match>
    </Switch>
  )
}

async function refresh({ media, year, period }: TimelineData) {
  try {
    await post(`/timeline/${media}/${year}/${period}/refresh`)
  } catch (error) {
    notifyError(errorMessage(error))
  }
  void queryClient.invalidateQueries({ queryKey: ['timeline', media, year, period] })
}

/** Turns while the timeline is being updated; pressing it updates it now. */
function RefreshButton(props: { page: TimelineData }) {
  const label = () => {
    if (props.page.syncing) return 'Updating'
    return props.page.syncedAt === null
      ? 'Update now'
      : `Updated ${since(props.page.syncedAt, now())}. Update now`
  }
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label()}
      title={label()}
      aria-disabled={props.page.syncing ? 'true' : undefined}
      onClick={() => !props.page.syncing && void refresh(props.page)}
    >
      <i
        class={['icon-[lucide--refresh-cw] size-4', { 'animate-spin': props.page.syncing }]}
        aria-hidden="true"
      />
    </Button>
  )
}

const TimelineSkeleton = () => <Covers label="Loading the timeline" />

function Covers(props: { label: string }) {
  return (
    <div role="status" aria-label={props.label}>
      <div class={`${dayGrid} py-5`}>
        <Skeleton class="hidden h-20 w-24 md:block" />
        <div class="covers" style={{ '--cover': '9.5rem' }}>
          <For each={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]}>{() => <Skeleton class="aspect-[2/3]" />}</For>
        </div>
      </div>
    </div>
  )
}
