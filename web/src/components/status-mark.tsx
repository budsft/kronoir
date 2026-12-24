import { Show } from 'solid-js'
import type { Media, Status } from '~/api/types'
import { statusIcon, statusLabel } from '~/lib/media'

/** The status of a title, stamped on its cover. Not started shows nothing. */
export function StatusMark(props: { status: Status; media: Media }) {
  return (
    <Show when={props.status !== 'planned'}>
      <span
        class={[
          'absolute bottom-0 left-0 flex size-7 items-center justify-center',
          props.status === 'watching' ? 'bg-foreground text-background' : 'bg-background text-foreground',
        ]}
        title={statusLabel(props.status, props.media)}
      >
        <i class={[statusIcon[props.status], 'size-3.5']} aria-hidden="true" />
        <span class="sr-only">{statusLabel(props.status, props.media)}</span>
      </span>
    </Show>
  )
}
