import { useQuery } from '@tanstack/solid-query'
import { useNavigate } from '@tanstack/solid-router'
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { put } from '~/api/client'
import { queryClient, timelineQuery } from '~/api/queries'
import type { Media, TimelinePage as TimelineData } from '~/api/types'
import { Async, Empty, Page, Skeleton } from '~/components/shell/page'
import { Button } from '~/components/ui/button'
import { today } from '~/lib/dates'
import { usesSeasons } from '~/lib/media'
import { periodName, periodSlug, shiftPeriod, type Period } from '~/lib/periods'
import { settings } from '~/lib/session'
import { dayId, DaySection } from './day-section'
import { DayStrip } from './day-strip'
import { CategoryTabs, FilterMenu } from './filters'
import { groupDays, nearestDay, type CategoryFilter } from './model'
import { PeriodPicker } from './period-picker'

/** How far below the top of the window a day counts as being read. */
const READING_LINE = 200

export function TimelinePage(props: { media: Media; period: Period; date?: string }) {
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
  createEffect(
    () => `/timeline/${props.media}/${props.period.year}/${props.period.period}`,
    (path) => {
      void put(path)
        .then(() => queryClient.invalidateQueries({ queryKey: ['timeline-year', props.media] }))
        .catch(() => undefined)
    },
  )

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
        <LoadedTimeline media={props.media} period={props.period} date={props.date} />
      </Async>
    </Page>
  )
}

function LoadedTimeline(props: { media: Media; period: Period; date?: string }) {
  const query = useQuery(() => timelineQuery(props.media, props.period.year, props.period.period))
  return (
    <Show when={query.data}>
      {(page) => <Timeline page={page()} date={props.date} />}
    </Show>
  )
}

function Timeline(props: { page: TimelineData; date?: string }) {
  const [category, setCategory] = createSignal<CategoryFilter>('all')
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

  onSettled(() => {
    let frame = 0
    const follow = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setReading(readingDate()))
    }
    follow()
    addEventListener('scroll', follow, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('scroll', follow)
    }
  })

  // Arriving from a title goes to its day.
  createEffect(
    () => props.date,
    (date) => {
      if (date) requestAnimationFrame(() => moveTo(date, false))
    },
  )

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
        <CategoryTabs media={props.page.media} value={shown()} onChange={setCategory} />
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
          <FilterMenu media={props.page.media} />
        </div>
      </div>
      <Show
        when={visible().length > 0}
        fallback={
          <Empty
            title={totals().total ? 'Everything here is hidden' : 'Nothing has a date here yet'}
            message={
              totals().total
                ? 'Your filters hide every title of this period.'
                : `No ${usesSeasons(props.page.media) ? 'premieres' : 'releases'} are listed for this period.`
            }
          />
        }
      >
        <For each={visible()} keyed={(day) => day.date}>
          {(day, index) => <DaySection day={day()} media={props.page.media} first={index() < 2} />}
        </For>
      </Show>
    </>
  )
}

function TimelineSkeleton() {
  return (
    <div role="status" aria-label="Loading the timeline">
      <Skeleton class="mt-12 h-20" />
      <div class="mt-16 grid gap-10 md:grid-cols-[9.5rem_1fr] lg:grid-cols-[12rem_1fr]">
        <Skeleton class="hidden h-20 md:block" />
        <div class="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-5">
          <For each={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]}>{() => <Skeleton class="aspect-[2/3]" />}</For>
        </div>
      </div>
    </div>
  )
}
