import type { Media, Status } from '~/api/types'
import { cn } from '~/lib/cn'
import { statusColor, statusLabel } from '~/lib/media'

/** The status of a title as a circle in its colour. An empty one is not started. */
export function StatusDot(props: { status: Status; media: Media; class?: string }) {
  return (
    <span
      class={cn(
        'relative size-2 shrink-0 rounded-full',
        props.status === 'planned'
          ? 'inset-ring-[1.5px] inset-ring-line-strong'
          : 'bg-(--status) shadow-[0_0_0_3px_color-mix(in_oklab,var(--status)_20%,transparent)]',
        props.class,
      )}
      style={{ '--status': statusColor(props.status) }}
      title={statusLabel(props.status, props.media)}
    >
      <span class="sr-only">{statusLabel(props.status, props.media)}</span>
    </span>
  )
}
