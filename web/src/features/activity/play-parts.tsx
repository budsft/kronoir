import type { JSX } from '@solidjs/web'
import { useInfiniteQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import { createMemo, Errored, Loading } from 'solid-js'
import { achievementsQuery } from '~/api/queries'
import type { ActivitySummary } from '~/api/types'
import { closePeek } from '~/features/title/peek-state'
import { cn } from '~/lib/cn'
import { percentOf } from './play-figures'

/** Some games have unlocks that no list describes. */
export const totalOf = (summary: ActivitySummary) => Math.max(summary.achievements, summary.unlocked)

export const percent = (summary: ActivitySummary) => percentOf(summary.unlocked, totalOf(summary))

/** A part that may arrive later than the rest, or not at all, without taking the dialog with it. */
export function Part(props: { problem: string; fallback?: JSX.Element; children: JSX.Element }) {
  return (
    <Errored fallback={<p class="text-[0.8125rem] text-muted">{props.problem}</p>}>
      <Loading fallback={props.fallback}>{props.children}</Loading>
    </Errored>
  )
}

/** Leads from a figure to its part of the full page. */
export function PartLink(props: {
  game: number
  to: 'play-history' | 'achievements'
  label: string
  class?: string
  children: JSX.Element
}) {
  return (
    <Link
      to="/$media/$id"
      params={{ media: 'game', id: String(props.game) }}
      hash={props.to}
      class={props.class}
      aria-label={props.label}
      title={props.label}
      onClick={closePeek}
    >
      {props.children}
    </Link>
  )
}

/** How much is unlocked, as a fine line. */
export function Progress(props: { summary: ActivitySummary; class?: string }) {
  return (
    <div
      class={cn('play-line ink-trophy', props.class)}
      style={{ '--share': String(percent(props.summary) / 100) }}
      role="progressbar"
      aria-label="Achievements unlocked"
      aria-valuemin={0}
      aria-valuemax={totalOf(props.summary)}
      aria-valuenow={props.summary.unlocked}
    />
  )
}

/** The latest unlocked achievements, latest first. */
export function useUnlocked(appId: () => number) {
  const query = useInfiniteQuery(() => achievementsQuery(appId(), 'unlocked'))
  return createMemo(() => query.data.pages[0]?.items ?? [])
}
