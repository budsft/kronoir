import type { JSX } from '@solidjs/web'
import { useQuery } from '@tanstack/solid-query'
import { createMemo, For, Show } from 'solid-js'
import { activityQuery } from '~/api/queries'
import type { ActivitySummary } from '~/api/types'
import { lastPlayedParts, recentOf } from '~/features/activity/play-figures'
import { Part, PartLink, percent, totalOf } from '~/features/activity/play-parts'
import { playtime, playtimeInWords, playtimeParts } from '~/features/progress/labels'
import { now, today } from '~/lib/clock'
import { addDays, formatInstant, formatTime } from '~/lib/dates'

type FigureProps = { summary: ActivitySummary; game: number }

/** The three figures that matter most in a game, each with its sign at the left. */
export function Figures(props: FigureProps & { class?: string }) {
  return (
    <div class={['play-figures', props.class]}>
      <PlayTime summary={props.summary} game={props.game} />
      <Show when={totalOf(props.summary) > 0}>
        <Unlocked summary={props.summary} game={props.game} />
      </Show>
      <LastPlayed summary={props.summary} game={props.game} />
    </div>
  )
}

/** It leads to its part of the page. */
function Figure(props: {
  icon: string
  label: string
  value: string
  unit: string | null
  note: JSX.Element
  /** The whole figure in words. */
  says: string
  to: 'play-history' | 'achievements'
  game: number
  class?: string
}) {
  return (
    <div class={['play-figure', props.class]}>
      <span class="play-sign" aria-hidden="true">
        <i class={props.icon} />
      </span>
      <div class="min-w-0">
        <p class="play-label">{props.label}</p>
        <PartLink game={props.game} to={props.to} label={props.says} class="play-value">
          <span data-word={/\d/.test(props.value) ? undefined : ''}>{props.value}</span>
          <Show when={props.unit}>
            <span class="play-unit">{props.unit}</span>
          </Show>
        </PartLink>
        <p class="play-note">{props.note}</p>
      </div>
    </div>
  )
}

function PlayTime(props: FigureProps) {
  const seconds = () => props.summary.playtimeSeconds
  const parts = createMemo(() => playtimeParts(seconds()))
  const unit = () => (parts().unit === 'h' ? (parts().amount === '1' ? 'hour' : 'hours') : 'min')
  return (
    <Figure
      icon="icon-[lucide--clock]"
      label="Play time"
      value={parts().amount}
      unit={unit()}
      says={`Played for ${playtimeInWords(seconds())}`}
      to="play-history"
      game={props.game}
      class="ink-playtime"
      note={
        <Part problem="" fallback={<>&nbsp;</>}>
          <Recently appId={props.summary.appId} />
        </Part>
      }
    />
  )
}

function Recently(props: { appId: number }) {
  const query = useQuery(() => activityQuery(props.appId))
  const total = createMemo(() => recentOf(query.data.days, today(), 14).reduce((sum, day) => sum + day, 0))
  /** When that was, is said beside it. */
  const before = () => {
    const days = query.data.days.length
    return days > 0 ? `On ${days} ${days === 1 ? 'day' : 'days'}` : 'Not in two weeks'
  }
  return <span>{total() > 0 ? `${playtime(total())} in two weeks` : before()}</span>
}

function Unlocked(props: FigureProps) {
  const total = () => totalOf(props.summary)
  return (
    <Figure
      icon="icon-[lucide--trophy]"
      label="Achievements"
      value={String(props.summary.unlocked)}
      unit={`of ${total()}`}
      says={`${props.summary.unlocked} of ${total()} achievements`}
      to="achievements"
      game={props.game}
      class="ink-trophy"
      note={`${percent(props.summary)}% unlocked`}
    />
  )
}

function LastPlayed(props: FigureProps) {
  const at = () => props.summary.lastPlayedAt
  const parts = createMemo(() => lastPlayedParts(at(), now()))
  /** The day is said already where it is today or yesterday. */
  const note = () => {
    const instant = at()
    if (instant === null) return ''
    return parts().unit ? formatInstant(instant) : `at ${formatTime(instant)}`
  }
  return (
    <Figure
      icon="icon-[lucide--gamepad-2]"
      label="Last played"
      value={parts().value}
      unit={parts().unit}
      says={`Last played: ${[parts().value, parts().unit].filter(Boolean).join(' ')}`}
      to="play-history"
      game={props.game}
      note={note()}
    />
  )
}

const DAYS = 28

/**
 * The last four weeks with a bar for each day, for a game without achievements.
 * If it was not played in them, those before it was played last.
 */
export function PlayDays(props: { appId: number }) {
  const query = useQuery(() => activityQuery(props.appId))
  const last = createMemo(() => {
    const day = query.data.days.at(-1)?.date
    return day && day <= addDays(today(), -DAYS) ? day : today()
  })
  const days = createMemo(() => recentOf(query.data.days, last(), DAYS))
  const most = () => Math.max(1, ...days())
  const played = () => days().filter((seconds) => seconds > 0).length
  return (
    <div class="play-days">
      <p class="play-label">
        {last() === today() ? 'The' : 'Its'} last four weeks,{' '}
        {played() === 1 ? 'played on one day' : `played on ${played()} days`}
      </p>
      <div aria-hidden="true">
        <For each={days()} keyed={false}>
          {(seconds) => (
            <span
              data-lit={seconds() > 0 ? '' : undefined}
              style={{ '--share': String(seconds() / most()) }}
            />
          )}
        </For>
      </div>
    </div>
  )
}
