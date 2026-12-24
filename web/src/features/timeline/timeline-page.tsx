import { useQuery } from '@tanstack/solid-query'
import { useNavigate } from '@tanstack/solid-router'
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
import { Button } from '~/components/ui/button'
import { now, today } from '~/lib/clock'
import { since } from '~/lib/dates'
import { usesSeasons } from '~/lib/media'
import { notifyError } from '~/lib/notify'
import { periodName, periodSlug, shiftPeriod, type Period } from '~/lib/periods'
import { settings } from '~/lib/session'
import { dayId, DaySection } from './day-section'
import { DayStrip } from './day-strip'
import { CategoryTabs, FilterMenu } from './filters'
import { lastCategory, rememberCategory, rememberPlace } from './memory'
import { completeCategories, groupDays, nearestDay, type CategoryFilter } from './model'
import { PeriodPicker } from './period-picker'
import { TimeMap } from './time-map'

/** How far below the top of the window a day counts as being read. */
const READING_LINE = 200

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
  const neighbour = (by: number) => shiftPeriod(props.media, props.period, by)
  const neighbourLabel = (by: number) => {
    const period = neighbour(by)
    return `${periodName(props.media, period.period)} ${period.year}`
  }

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

  return (
    <Page>
      <div class="flex items-end justify-between gap-4 pt-8 sm:pt-12">
        <PeriodPicker media={props.media} period={props.period} onSelect={open} />
        <div class="flex shrink-0 sm:gap-1 sm:pb-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label={neighbourLabel(-1)}
            title={neighbourLabel(-1)}
            onClick={() => open(neighbour(-1))}
          >
            <i class="icon-[lucide--arrow-left] size-5" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={neighbourLabel(1)}
            title={neighbourLabel(1)}
            onClick={() => open(neighbour(1))}
          >
            <i class="icon-[lucide--arrow-right] size-5" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <Async problem="This timeline could not be loaded" fallback={<TimelineSkeleton />}>
        <LoadedTimeline {...props} />
      </Async>
    </Page>
  )
}

function LoadedTimeline(props: { media: Media; period: Period; date?: string; title?: number }) {
  const query = useQuery(() => timelineQuery(props.media, props.period.year, props.period.period))
  return (
    <Show when={query.data}>
      {(page) => <Timeline page={page()} period={props.period} date={props.date} title={props.title} />}
    </Show>
  )
}

function Timeline(props: { page: TimelineData; period: Period; date?: string; title?: number }) {
  const navigate = useNavigate()
  const [category, setCategory] = createSignal<CategoryFilter>(() => lastCategory(props.page.media))
  // A category can be switched off in settings while it is selected.
  const shown = createMemo((): CategoryFilter => {
    const selected = category()
    const enabled = settings().shelves[props.page.media].categories
    return selected !== 'all' && enabled.includes(selected) ? selected : 'all'
  })
  const days = createMemo(() => groupDays(props.page, shown(), settings().timeline))
  const visible = createMemo(() => days().filter((day) => day.items.length > 0))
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
    const day = nearestDay(visible(), date)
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
  createEffect(visible, follow)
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
  onCleanup(() => clearTimeout(pointing))
  createEffect(
    () => {
      const { date, title } = props
      const onScreen = visible().some((day) => day.items.some((item) => item.id === title))
      return { date, title, ready: visible().length > 0, onScreen }
    },
    ({ date, title, ready, onScreen }) => {
      if (!date || !ready) return
      if (title && !onScreen) setCategory('all')
      const arrival = requestAnimationFrame(() => {
        const card = title ? document.querySelector(`[data-title="${title}"]`) : null
        if (title && card) {
          card.scrollIntoView({ behavior: 'instant', block: 'center' })
          setHighlighted(title)
          clearTimeout(pointing)
          pointing = setTimeout(() => setHighlighted(null), 2600)
        } else moveTo(date, false)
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
      <div class="sticky top-0 z-30 -mx-3 mt-4 bg-background px-3 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-5 after:bg-linear-to-b after:from-background after:to-transparent">
        <DayStrip
          startsOn={props.page.startsOn}
          endsOn={props.page.endsOn}
          days={days()}
          date={reading()}
          onMove={moveTo}
        />
      </div>
      <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pb-6 pt-3">
        <CategoryTabs
          media={props.page.media}
          value={shown()}
          complete={complete()}
          onChange={(next) => {
            setCategory(next)
            rememberCategory(props.page.media, next)
          }}
        />
        <div class="ml-auto flex items-center gap-1">
          <p class="figures mr-3 text-sm text-muted">
            <Show
              when={totals().total === 0 || totals().settled < totals().total}
              fallback={`Complete. All ${totals().total} settled.`}
            >
              {totals().settled} of {totals().total} settled
            </Show>
          </p>
          <Show when={containsToday() && visible().length > 0}>
            <Button variant="ghost" size="sm" onClick={() => moveTo(today(), true)}>
              Go to today
            </Button>
          </Show>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Time map"
            title="Time map"
            disabled={visible().length === 0}
            onClick={() => setMapOpen(true)}
          >
            <i class="icon-[lucide--clock] size-4" aria-hidden="true" />
          </Button>
          <RefreshButton page={props.page} />
          <FilterMenu media={props.page.media} />
        </div>
      </div>
      <TimeMap
        open={mapOpen()}
        media={props.page.media}
        period={props.period}
        startsOn={props.page.startsOn}
        endsOn={props.page.endsOn}
        days={visible()}
        date={reading()}
        onChoose={(date) => {
          setMapOpen(false)
          // The page can only scroll once the dialog has let go of it.
          setTimeout(() => moveTo(date, true), 60)
        }}
        onClose={() => setMapOpen(false)}
      />
      <Show when={props.page.error}>
        <p role="alert" class="mb-6 flex flex-wrap items-center gap-x-4 gap-y-1 border-y py-3 text-sm">
          <span class="text-danger">This timeline could not be updated.</span>
          <span class="text-muted">{props.page.error}.</span>
        </p>
      </Show>
      <Show
        when={visible().length > 0}
        fallback={<NothingToShow page={props.page} hidden={totals().total} />}
      >
        <For each={visible()} keyed={(day) => day.date}>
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

function TimelineSkeleton() {
  return (
    <>
      <Skeleton class="mt-12 h-20" />
      <Covers label="Loading the timeline" />
    </>
  )
}

function Covers(props: { label: string }) {
  return (
    <div role="status" aria-label={props.label}>
      <div class="mt-16 grid gap-10 md:grid-cols-[9.5rem_1fr] lg:grid-cols-[12rem_1fr]">
        <Skeleton class="hidden h-20 md:block" />
        <div class="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-5">
          <For each={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]}>{() => <Skeleton class="aspect-[2/3]" />}</For>
        </div>
      </div>
    </div>
  )
}
