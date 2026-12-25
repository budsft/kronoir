import { useQuery } from '@tanstack/solid-query'
import { createMemo, For } from 'solid-js'
import { overviewQuery } from '~/api/queries'
import type { BoxSettings, GlassSettings, Media, ProgressItem } from '~/api/types'
import { BoxShelves } from '~/features/progress/box-shelves'
import { GlassCard } from '~/features/progress/glass-card'
import { Cover } from '~/components/cover'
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

/** Real titles where there are some, so the preview looks like the shelf. */
function usePreviewItems(media: () => Media | undefined) {
  const query = useQuery(() => overviewQuery())
  return createMemo(() => {
    const own = query.data.inRotation.filter((item) => !media() || item.media === media())
    return [...own, ...samples].slice(0, 3)
  })
}

/** A few covers at the chosen sizes, a little smaller than on their page. */
export function SizePreview() {
  const items = usePreviewItems(() => undefined)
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

export function GlassPreview(props: { look: GlassSettings; media?: Media }) {
  const items = usePreviewItems(() => props.media)
  return (
    <div class="mb-9 grid max-w-3xl grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-3 pt-4 [&>:nth-child(n+3)]:max-sm:hidden">
      <For each={items()} keyed={(item) => `${item.media}-${item.id}`}>
        {(item) => <GlassCard item={item()} look={props.look} />}
      </For>
    </div>
  )
}

export function BoxPreview(props: { look: BoxSettings; media?: Media }) {
  const items = usePreviewItems(() => props.media)
  return (
    <div class="mb-9 max-w-3xl">
      <BoxShelves items={items()} look={props.look} width="13.5rem" />
    </div>
  )
}
