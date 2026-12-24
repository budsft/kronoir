import { useQuery } from '@tanstack/solid-query'
import { createMemo, For } from 'solid-js'
import { overviewQuery } from '~/api/queries'
import type { BoxSettings, GlassSettings, Media, ProgressItem } from '~/api/types'
import { BoxShelves } from '~/features/progress/box-shelves'
import { GlassCard } from '~/features/progress/glass-card'
import { today } from '~/lib/clock'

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

export function GlassPreview(props: { look: GlassSettings; media?: Media }) {
  const items = usePreviewItems(() => props.media)
  return (
    <div class="mb-7 grid max-w-3xl grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-3 [&>:nth-child(n+3)]:max-sm:hidden">
      <For each={items()} keyed={(item) => `${item.media}-${item.id}`}>
        {(item) => <GlassCard item={item()} look={props.look} />}
      </For>
    </div>
  )
}

export function BoxPreview(props: { look: BoxSettings; media?: Media }) {
  const items = usePreviewItems(() => props.media)
  return (
    <div class="mb-9 max-w-3xl pt-6">
      <BoxShelves items={items()} look={props.look} />
    </div>
  )
}
