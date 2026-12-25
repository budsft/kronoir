import { createSignal, For } from 'solid-js'
import type { LibraryEntry, Media, Status } from '~/api/types'
import { Button } from '~/components/ui/button'
import { formatInstant } from '~/lib/dates'
import { changeStatus, type Trackable } from '~/lib/library'
import { statusColor, statusIcon, statusLabel } from '~/lib/media'

type Action = { to: Status; label: string; icon: string; main?: boolean }

/** What can be done next, most likely first. */
function actionsFor(status: Status, media: Media): Action[] {
  const start = {
    to: 'watching',
    label: media === 'game' ? 'Play' : 'Watch',
    icon: statusIcon.watching,
  } as const
  switch (status) {
    case 'planned':
      return [
        { ...start, main: true },
        { to: 'finished', label: 'Finished already', icon: statusIcon.finished },
        { to: 'skipped', label: 'Skip', icon: statusIcon.skipped },
      ]
    case 'watching':
      return [
        { to: 'finished', label: 'Finish', icon: statusIcon.finished, main: true },
        { to: 'stashed', label: 'Stash', icon: statusIcon.stashed },
        { to: 'dropped', label: 'Drop', icon: statusIcon.dropped },
      ]
    case 'stashed':
      return [
        { ...start, label: 'Resume', main: true },
        { to: 'planned', label: 'Reset', icon: 'icon-[lucide--undo-2]' },
      ]
    case 'finished':
      return [
        { ...start, label: media === 'game' ? 'Play again' : 'Watch again' },
        { to: 'planned', label: 'Reset', icon: 'icon-[lucide--undo-2]' },
      ]
    case 'skipped':
    case 'dropped':
      return [
        { ...start, main: true },
        { to: 'planned', label: 'Bring back', icon: 'icon-[lucide--undo-2]' },
      ]
  }
}

export function StatusActions(props: {
  item: Trackable
  onChanged?: (status: Status) => void
  class?: string
}) {
  const [busy, setBusy] = createSignal(false)
  const change = async (to: Status) => {
    setBusy(true)
    const saved = await changeStatus(props.item, to)
    setBusy(false)
    if (saved) props.onChanged?.(to)
  }
  return (
    <div class={['flex flex-wrap gap-2', props.class]}>
      <For each={actionsFor(props.item.status, props.item.media)} keyed={(action) => action.to}>
        {(action) => (
          <Button
            variant={action().to === 'planned' ? 'outline' : action().main ? 'status' : 'status-soft'}
            style={{ '--status': statusColor(action().to) }}
            disabled={busy()}
            onClick={() => void change(action().to)}
          >
            <i class={[action().icon, 'size-4']} aria-hidden="true" />
            {action().label}
          </Button>
        )}
      </For>
    </div>
  )
}

/** "Watching since 3 Oct 2026", or just the status when there is no date. */
export function StatusLine(props: {
  media: Media
  status: Status
  entry: LibraryEntry | null
  class?: string
}) {
  const since = () => {
    const entry = props.entry
    const on = (word: string, instant: number | null | undefined) =>
      instant ? ` ${word} ${formatInstant(instant)}` : ''
    switch (entry?.status) {
      case 'watching':
      case 'stashed':
        return on('since', entry.startedAt)
      case 'finished':
        return on('on', entry.finishedAt)
      case 'dropped':
        return on('on', entry.droppedAt)
      default:
        return ''
    }
  }
  return (
    <p class={['flex items-center gap-2 text-sm', props.class]}>
      <i
        class={[statusIcon[props.status], 'size-4 status-text']}
        style={{ '--status': statusColor(props.status) }}
        aria-hidden="true"
      />
      <span>
        <span class="status-text" style={{ '--status': statusColor(props.status) }}>
          {statusLabel(props.status, props.media)}
        </span>
        <span class="text-muted">{since()}</span>
      </span>
    </p>
  )
}
