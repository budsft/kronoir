import { createMemo, For } from 'solid-js'
import type { Audience as AudienceData } from '~/api/types'

const number = new Intl.NumberFormat()

/** How MyAnimeList members have the title on their lists. */
export function Audience(props: { audience: AudienceData }) {
  const rows = createMemo(() => {
    const { watching, completed, onHold, dropped, planned } = props.audience
    return [
      { label: 'Watching', count: watching, color: 'bg-watching' },
      { label: 'Completed', count: completed, color: 'bg-finished' },
      { label: 'On hold', count: onHold, color: 'bg-stashed' },
      { label: 'Dropped', count: dropped, color: 'bg-dropped' },
      { label: 'Plan to watch', count: planned, color: 'bg-foreground/40' },
    ]
  })
  const most = createMemo(() => Math.max(1, ...rows().map((row) => row.count)))
  return (
    <dl class="space-y-2.5 text-sm">
      <For each={rows()}>
        {(row) => (
          <div class="grid grid-cols-[7rem_1fr_5.5rem] items-center gap-4">
            <dt class="text-muted">{row.label}</dt>
            <span class="h-1.5" aria-hidden="true">
              <span
                class={['block h-full rounded-full', row.color]}
                style={{ width: `${(row.count / most()) * 100}%` }}
              />
            </span>
            <dd class="figures text-right">{number.format(row.count)}</dd>
          </div>
        )}
      </For>
    </dl>
  )
}
