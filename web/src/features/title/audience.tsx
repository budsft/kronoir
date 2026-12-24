import { createMemo, For } from 'solid-js'
import type { Audience as AudienceData } from '~/api/types'

const number = new Intl.NumberFormat()

/** How MyAnimeList members have the title on their lists. */
export function Audience(props: { audience: AudienceData }) {
  const rows = createMemo(() => {
    const { watching, completed, onHold, dropped, planned } = props.audience
    return [
      { label: 'Watching', count: watching },
      { label: 'Completed', count: completed },
      { label: 'On hold', count: onHold },
      { label: 'Dropped', count: dropped },
      { label: 'Plan to watch', count: planned },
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
                class="block h-full rounded-r-xs bg-foreground/70"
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
