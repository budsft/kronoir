import { useQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { journeyQuery } from '~/api/queries'
import type { JourneyItem, Media } from '~/api/types'
import { Cover } from '~/components/cover'
import { Async, Empty, Page, Skeleton } from '~/components/shell/page'
import { TopRow } from '~/components/shell/top-row'
import { Button, buttonVariants } from '~/components/ui/button'
import { openPeek } from '~/features/title/peek-state'
import { today } from '~/lib/clock'
import { formatDate, monthName, monthShort } from '~/lib/dates'
import { mediaLabel, statusColor, statusLabel } from '~/lib/media'
import { dragScroll } from './drag-scroll'
import { layOut, monthAt, positionOf, SLOT, type Placed } from './layout'
import { MonthStrip } from './month-strip'

export function JourneyPage(props: { media: Media; title?: number }) {
  return (
    <Async problem="Your journey could not be loaded" fallback={<JourneySkeleton />}>
      <Loaded {...props} />
    </Async>
  )
}

function Loaded(props: { media: Media; title?: number }) {
  const query = useQuery(() => journeyQuery(props.media))
  return (
    <Show when={query.data}>
      {(items) => (
        <Show
          when={items().length > 0}
          fallback={
            <Page>
              <TopRow media={props.media}>
                <h1 class="display text-[clamp(1.625rem,6vw,2.5rem)]">Journey</h1>
              </TopRow>
              <Empty
                title="Your first marker is still ahead"
                message="Everything you finish or drop finds its place here, in the order it happened."
              >
                <Link
                  to="/$media/progress"
                  params={{ media: props.media }}
                  class={buttonVariants({ variant: 'outline' })}
                >
                  See what is in progress
                </Link>
              </Empty>
            </Page>
          }
        >
          <Journey media={props.media} items={items()} title={props.title} />
        </Show>
      )}
    </Show>
  )
}

function Journey(props: { media: Media; items: readonly JourneyItem[]; title?: number }) {
  let area!: HTMLDivElement
  const layout = createMemo(() => layOut(props.items, today()))
  /** Where the page is on the line, from its very start to its very end. */
  const [reading, setReading] = createSignal(0)
  const [middle, setMiddle] = createSignal(0)
  const [reach, setReach] = createSignal(1600)
  const month = createMemo(() => monthAt(layout().months, reading()))
  const now = createMemo(() => positionOf(layout().months, today()))
  // Only what is near is drawn; a long journey has hundreds of covers.
  const near = createMemo(() => {
    const step = Math.round(middle() / 400) * 400
    return layout().items.filter((entry) => Math.abs(entry.x - step) < reach())
  })

  const [highlighted, setHighlighted] = createSignal<number | null>(null)
  const scrollTo = (left: number, settle: boolean) =>
    area.scrollTo({ left, behavior: settle ? 'smooth' : 'instant' })
  const goTo = (x: number, settle = true) =>
    scrollTo((x * (area.scrollWidth - area.clientWidth)) / area.scrollWidth, settle)
  const goToMonth = (key: string, settle: boolean) => {
    const target = layout().months.find((entry) => entry.key === key)
    if (target) goTo(target.x + target.width / 2, settle)
  }
  const step = (by: number) => {
    const { months } = layout()
    const index = months.findIndex((entry) => entry.key === month()?.key)
    const target = months[Math.min(months.length - 1, Math.max(0, index + by))]
    if (target) goToMonth(target.key, true)
  }

  onSettled(() => {
    const read = () => {
      const rest = area.scrollWidth - area.clientWidth
      setMiddle(area.scrollLeft + area.clientWidth / 2)
      setReading(rest > 0 ? (area.scrollLeft * area.scrollWidth) / rest : area.scrollWidth)
    }
    const measure = new ResizeObserver(() => {
      setReach(area.clientWidth * 1.25 + 400)
      read()
    })
    measure.observe(area)
    area.addEventListener('scroll', read, { passive: true })
    const undoDrag = dragScroll(area)
    goTo(now() ?? layout().width, false)
    read()
    return () => {
      measure.disconnect()
      area.removeEventListener('scroll', read)
      undoDrag()
    }
  })

  // Arriving from a search goes to the title and points it out.
  createEffect(
    () => {
      const target = layout().items.find((entry) => entry.item.id === props.title)
      return target ? { id: target.item.id, x: target.x } : null
    },
    (target) => {
      if (!target) return
      const frame = requestAnimationFrame(() => scrollTo(target.x - area.clientWidth / 2, false))
      setHighlighted(target.id)
      const done = setTimeout(() => setHighlighted(null), 2600)
      return () => {
        cancelAnimationFrame(frame)
        clearTimeout(done)
      }
    },
  )

  const tools = [
    { label: 'Previous year', by: -12, icon: 'icon-[lucide--chevrons-left]' },
    { label: 'Previous month', by: -1, icon: 'icon-[lucide--chevron-left]' },
    { label: 'Next month', by: 1, icon: 'icon-[lucide--chevron-right]' },
    { label: 'Next year', by: 12, icon: 'icon-[lucide--chevrons-right]' },
  ]
  return (
    <>
      <Page class="pb-0 pointer-coarse:pb-0">
        <TopRow
          media={props.media}
          tools={
            <div class="flex min-w-0 flex-1 basis-120 flex-wrap items-center justify-end gap-x-5 gap-y-1 max-xl:pb-3">
              <MonthStrip months={layout().months} current={month()?.key ?? ''} onMove={goToMonth} />
              <p class="figures text-sm text-muted">
                {props.items.length} {props.items.length === 1 ? 'title' : 'titles'}
              </p>
              <div class="flex items-center">
                <For each={tools.slice(0, 2)}>{(tool) => <Tool {...tool} onPress={step} />}</For>
                <Button variant="ghost" size="sm" onClick={() => goTo(now() ?? layout().width)}>
                  Today
                </Button>
                <For each={tools.slice(2)}>{(tool) => <Tool {...tool} onPress={step} />}</For>
              </div>
            </div>
          }
        >
          {/* As wide as the longest month, so that nothing beside it moves. */}
          <h1
            class="display whitespace-nowrap text-[clamp(1.625rem,6vw,2.5rem)] sm:min-w-[7.4em]"
            aria-live="polite"
          >
            <Show when={month()}>
              {(shown) => (
                <>
                  {monthName(shown().month)} <span class="figures italic text-muted">{shown().year}</span>
                </>
              )}
            </Show>
          </h1>
        </TopRow>
      </Page>
      <div
        ref={(element) => (area = element)}
        role="region"
        aria-label={`Your ${mediaLabel[props.media]} journey`}
        tabindex="0"
        class="no-scrollbar relative cursor-grab select-none overflow-x-auto overflow-y-hidden overscroll-x-contain -outline-offset-2 data-dragging:cursor-grabbing pointer-coarse:pb-20"
      >
        <div
          class="relative h-[clamp(34rem,calc(100dvh-6rem),44rem)]"
          style={{ width: `${layout().width}px`, 'min-width': '100%' }}
        >
          <span class="absolute inset-x-0 top-1/2 h-px bg-line-strong" aria-hidden="true" />
          <For each={layout().months}>
            {(entry) => (
              <Show when={entry.count > 0 || entry.month === 1}>
                <span
                  class="absolute top-1/2 text-xs text-faint"
                  style={{ left: `${entry.x}px` }}
                  aria-hidden="true"
                >
                  <span class="absolute -top-1.5 h-3 w-px bg-line-strong" />
                  <span class="absolute left-1.5 top-1.5 whitespace-nowrap bg-background pr-1">
                    {entry.month === 1 ? (
                      <b class="font-medium text-foreground">{entry.year}</b>
                    ) : (
                      monthShort(entry.month)
                    )}
                  </span>
                </span>
              </Show>
            )}
          </For>
          <Show when={now()}>
            {(x) => (
              <span
                class="absolute top-1/2 z-10 h-5 w-0.5 -translate-y-1/2 bg-now"
                style={{ left: `${x()}px` }}
                aria-hidden="true"
              >
                <span class="absolute left-2 top-1/2 -translate-y-1/2 bg-background px-1 text-xs font-medium text-now">
                  Today
                </span>
              </span>
            )}
          </Show>
          <For each={near()} keyed={(entry) => entry.item.id}>
            {(entry) => <Marker entry={entry()} highlighted={highlighted() === entry().item.id} />}
          </For>
        </div>
      </div>
    </>
  )
}

function Tool(props: { label: string; by: number; icon: string; onPress: (by: number) => void }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={props.label}
      title={props.label}
      onClick={() => props.onPress(props.by)}
    >
      <i class={[props.icon, 'size-5']} aria-hidden="true" />
    </Button>
  )
}

/** A cover hung above or below the line, on a thread to its date. */
function Marker(props: { entry: Placed; highlighted: boolean }) {
  let art!: HTMLDivElement
  const item = () => props.entry.item
  const above = () => props.entry.lane === 0
  const thread = () => (props.entry.low ? 50 : 24)
  return (
    <article
      class="group absolute"
      style={{
        width: `${SLOT - 26}px`,
        left: `${props.entry.x - (SLOT - 26) / 2}px`,
        ...(above() ? { bottom: `calc(50% + ${thread()}px)` } : { top: `calc(50% + ${thread()}px)` }),
      }}
    >
      {/* The thread is tied to the line with a knot in the colour of the status. */}
      <span
        class={['absolute left-1/2 w-px bg-line-strong', above() ? 'top-full' : 'bottom-full']}
        style={{ height: `${thread()}px`, '--status': statusColor(item().status) }}
        title={statusLabel(item().status, item().media)}
      >
        <span
          class={[
            'absolute left-1/2 size-2.5 -translate-x-1/2 rounded-full bg-(--status) shadow-[0_0_0_3px_var(--background)]',
            above() ? '-bottom-1.25' : '-top-1.25',
          ]}
        />
        <span class="sr-only">{statusLabel(item().status, item().media)}</span>
      </span>
      <div class={['flex gap-2', above() ? 'flex-col-reverse' : 'flex-col']}>
        <div
          ref={(element) => (art = element)}
          class={['relative rounded-md lit', { arrival: props.highlighted }]}
        >
          <Cover
            src={item().imageUrl}
            title={item().title}
            tint={item().tint}
            dimmed={item().status === 'dropped'}
          />
        </div>
        <div class="min-w-0 text-[0.8125rem] leading-tight">
          <button
            type="button"
            class="line-clamp-2 text-left font-medium after:absolute after:inset-0 focus-visible:outline-none"
            onClick={() => openPeek(item(), art)}
          >
            {item().title}
          </button>
          <p class="mt-0.5 text-xs text-muted">{formatDate(props.entry.date, 'short')}</p>
        </div>
      </div>
    </article>
  )
}

function JourneySkeleton() {
  return (
    <Page>
      <TopRow>
        <Skeleton class="h-9 w-64" />
      </TopRow>
      <div role="status" aria-label="Loading your journey">
        <Skeleton class="mt-6 h-96" />
      </div>
    </Page>
  )
}
