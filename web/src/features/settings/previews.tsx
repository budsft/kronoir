import { useQuery } from '@tanstack/solid-query'
import { createEffect, createMemo, createSignal, For, onCleanup } from 'solid-js'
import { overviewQuery } from '~/api/queries'
import type { BoxSettings, DialogLook, GlassSettings, LandingLook, Media, ProgressItem } from '~/api/types'
import { BoxShelves } from '~/features/progress/box-shelves'
import { CompactCard } from '~/features/progress/compact-card'
import { GlassCard } from '~/features/progress/glass-card'
import { PosterCard } from '~/features/progress/poster-card'
import { landAround, LANDING_TIME } from '~/features/timeline/landing'
import { LandingCover } from '~/features/timeline/landing-cover'
import { Cover } from '~/components/cover'
import { Button } from '~/components/ui/button'
import { today } from '~/lib/clock'
import { coverWidth } from '~/lib/covers'

const invented = (id: number, title: string, tint: string): ProgressItem => ({
  media: 'movie',
  id,
  title,
  imageUrl: null,
  tint,
  status: 'watching',
  group: 'current',
  addedAt: Date.now(),
  startedAt: Date.now(),
  completedAt: null,
  releasedOn: today(),
  endedOn: null,
  seasonNumber: null,
  airsToday: false,
  nextAiringAt: null,
  activity: null,
})

const samples = [
  invented(-1, 'The Long Evening', 'oklch(0.55 0.12 30)'),
  invented(-2, 'Harbour Lights', 'oklch(0.5 0.1 235)'),
  invented(-3, 'A Field in Winter', 'oklch(0.55 0.09 145)'),
]

const playedSamples = samples.map((item, index): ProgressItem => ({
  ...item,
  media: 'game',
  activity: {
    appId: item.id,
    playtimeSeconds: [151_200, 12_900, 4_464_000][index]!,
    lastPlayedAt: Date.now(),
    achievements: 32,
    unlocked: 20,
  },
}))

/** Real titles where there are some, so the preview looks like the shelf. */
function usePreviewItems(fits: (item: ProgressItem) => boolean = () => true, invented = samples) {
  const query = useQuery(() => overviewQuery())
  return createMemo(() => [...query.data.inRotation.filter(fits), ...invented].slice(0, 3))
}

/** A few covers at the chosen sizes, a little smaller than on their page. */
export function SizePreview() {
  const items = usePreviewItems()
  return (
    <div class="mt-7 flex flex-wrap items-end gap-x-10 gap-y-6" aria-hidden="true">
      <For
        each={
          [
            { kind: 'timeline', name: 'Timeline' },
            { kind: 'poster', name: 'Progress' },
          ] as const
        }
      >
        {(place) => (
          <div>
            <div class="flex items-end gap-3">
              <For each={items().slice(0, 2)}>
                {(item) => (
                  <div
                    class="transition-[width] duration-300 ease-out"
                    style={{ width: `calc(${coverWidth(place.kind)} * 0.6)` }}
                  >
                    <Cover src={item.imageUrl} title="" tint={item.tint} class="rounded-sm" />
                  </div>
                )}
              </For>
            </div>
            <p class="mt-2.5 text-[0.8125rem] text-muted">{place.name}</p>
          </div>
        )}
      </For>
    </div>
  )
}

/** A day of a timeline, on which the middle title is pointed out in the chosen way. */
export function LandingPreview(props: { look: LandingLook }) {
  const items = usePreviewItems()
  const [landing, setLanding] = createSignal<LandingLook | null>(null)
  let middle!: HTMLDivElement
  let frame = 0
  let pointing: ReturnType<typeof setTimeout> | undefined
  let clear = () => {}
  const stop = () => {
    cancelAnimationFrame(frame)
    clearTimeout(pointing)
    clear()
    clear = () => {}
  }
  onCleanup(stop)
  const play = (look: LandingLook) => {
    stop()
    setLanding(null)
    // It begins anew only after it was gone for a moment.
    frame = requestAnimationFrame(() => {
      setLanding(look)
      clear = landAround(middle, look)
      pointing = setTimeout(() => {
        stop()
        setLanding(null)
      }, LANDING_TIME)
    })
  }
  createEffect(() => props.look, play, { defer: true })
  return (
    <div class="mt-7 flex flex-wrap items-end gap-x-10 gap-y-5">
      <div data-day class="flex gap-8 max-sm:gap-5" aria-hidden="true">
        <header>
          <p class="display figures text-6xl">{Number(today().slice(8))}</p>
        </header>
        <div class="flex gap-4">
          <For each={items()} keyed={(item) => `${item.media}-${item.id}`}>
            {(item, index) => (
              <div
                ref={(element) => {
                  if (index() === 1) middle = element
                }}
                data-title
                class="w-[clamp(3.5rem,18vw,6.5rem)]"
              >
                <LandingCover landing={index() === 1 ? landing() : null} image={item().imageUrl}>
                  <Cover src={item().imageUrl} title="" tint={item().tint} />
                </LandingCover>
              </div>
            )}
          </For>
        </div>
      </div>
      <Button variant="outline" size="sm" onClick={() => play(props.look)}>
        <i class="icon-[lucide--play] size-3.5" aria-hidden="true" />
        Play
      </Button>
    </div>
  )
}

/** Left, top, width and height of a part, in rem of the real dialog. */
type Place = readonly [left: number, top: number, width: number, height: number]

const dialogs: Record<DialogLook, { sheet: Place; cover: Place; name: Place; text: Place[]; main: Place }> = {
  wide: {
    sheet: [0, 0, 68.5, 26],
    cover: [0, 0, 17.3, 26],
    name: [19, 3, 18, 2.6],
    text: [
      [19, 9, 29, 6],
      [54.5, 4, 12, 13.5],
    ],
    main: [19, 20.5, 8, 3],
  },
  column: {
    sheet: [0, 0, 54, 33],
    cover: [1.75, 1.75, 14, 21],
    name: [18, 3.5, 20, 3],
    text: [[18, 10, 34, 18.5]],
    main: [1.75, 25.5, 14, 3],
  },
  letterhead: {
    sheet: [0, 0, 52, 36],
    cover: [2, 2, 10, 15],
    name: [14, 3.5, 24, 3.6],
    text: [
      [2, 20, 28, 8.5],
      [33, 20, 17, 13.5],
    ],
    main: [14, 14, 8, 3],
  },
  overhang: {
    sheet: [5, 0, 52, 33],
    cover: [0, 5.6, 14.5, 21.75],
    name: [17, 3.5, 20, 3],
    text: [[17, 10, 37, 13.5]],
    main: [17, 28, 8, 3],
  },
}

const placed = ([left, top, width, height]: Place) => ({
  left: `${left}em`,
  top: `${top}em`,
  width: `${width}em`,
  height: `${height}em`,
})

/** The dialog in small, with one em for each rem it really has. */
export function DialogPreview(props: { look: DialogLook }) {
  const items = usePreviewItems()
  const parts = () => dialogs[props.look]
  const width = () => parts().sheet[0] + parts().sheet[2]
  return (
    <span class="absolute inset-0 flex items-center justify-center text-[calc(100cqw/76)]">
      <span
        class="relative block shrink-0"
        style={{
          width: `${width()}em`,
          height: `${parts().sheet[3]}em`,
          '--tint': items()[0]?.tint ?? 'oklch(0.6 0 0)',
        }}
      >
        <span
          class="absolute overflow-hidden rounded-[1.75em] bg-raised shadow-float"
          style={placed(parts().sheet)}
        >
          <span class="block h-[20em] bg-tint-fade [--tint-end:var(--raised)]" />
        </span>
        <span class="absolute" style={placed(parts().cover)}>
          <Cover
            src={items()[0]?.imageUrl ?? null}
            title=""
            tint={items()[0]?.tint}
            class={props.look === 'wide' ? 'rounded-none rounded-l-[1.75em]' : 'rounded-[1em]'}
          />
        </span>
        <span class="absolute rounded-full bg-foreground/80" style={placed(parts().name)} />
        <For each={parts().text}>
          {(place) => (
            <span
              class="absolute bg-[repeating-linear-gradient(var(--line-strong)_0_1em,transparent_1em_2.5em)]"
              style={placed(place)}
            />
          )}
        </For>
        <span class="absolute rounded-full bg-finished" style={placed(parts().main)} />
      </span>
    </span>
  )
}

export function CompactPreview() {
  const items = usePreviewItems()
  return (
    <div class="mb-9 grid max-w-3xl grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-4 [&>:nth-child(n+3)]:max-sm:hidden">
      <For each={items()} keyed={(item) => `${item.media}-${item.id}`}>
        {(item) => <CompactCard item={item()} />}
      </For>
    </div>
  )
}

/** Games that were played, because only they have a play time to show. */
export function PosterPreview() {
  const items = usePreviewItems((item) => item.activity !== null, playedSamples)
  return (
    <div class="mb-9 grid max-w-2xl grid-cols-[repeat(auto-fit,minmax(9.25rem,1fr))] gap-4 [&>:nth-child(n+3)]:max-sm:hidden">
      <For each={items()} keyed={(item) => `${item.media}-${item.id}`}>
        {(item) => <PosterCard item={item()} />}
      </For>
    </div>
  )
}

export function GlassPreview(props: { look: GlassSettings; media?: Media }) {
  const items = usePreviewItems((item) => !props.media || item.media === props.media)
  return (
    <div class="mb-9 grid max-w-3xl grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-3 pt-1 [&>:nth-child(n+3)]:max-sm:hidden">
      <For each={items()} keyed={(item) => `${item.media}-${item.id}`}>
        {(item) => <GlassCard item={item()} look={props.look} />}
      </For>
    </div>
  )
}

export function BoxPreview(props: { look: BoxSettings; media?: Media }) {
  const items = usePreviewItems((item) => !props.media || item.media === props.media)
  return (
    <div class="mb-9 max-w-3xl">
      <BoxShelves items={items()} look={props.look} width="13.5rem" />
    </div>
  )
}
