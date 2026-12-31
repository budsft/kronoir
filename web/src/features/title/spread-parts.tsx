import { createMemo, Show } from 'solid-js'
import type { DialogLook, TitlePage } from '~/api/types'
import { StatusActions, StatusLine } from '~/components/status-actions'
import { cn } from '~/lib/cn'
import { formatDate } from '~/lib/dates'
import { mediaLabel } from '~/lib/media'
import { trackable } from './details'
import { factsOf } from './facts'
import type { Peeked } from './peek-state'

/** `full` is for a cover that fills one end, without corners of its own. */
export type Frame = { grid: string; cover: string; sheet?: string; full?: boolean }

/**
 * What the looks of the dialog differ in before the title is loaded: the grid,
 * where the cover stands in it, and how large the name is. The cover comes
 * first and takes the first cell, and what is loaded fills the others.
 */
export const frames: Record<DialogLook, Frame & { name: string }> = {
  wide: {
    grid: 'grid-cols-[calc(var(--height)*2/3)_minmax(0,1fr)_16rem] grid-rows-[minmax(0,1fr)] max-lg:grid-cols-[calc(var(--height)*0.6)_minmax(0,1fr)]',
    cover: 'overflow-hidden rounded-l-xl bg-tint',
    name: 'text-[2rem] leading-[1.06]',
    full: true,
  },
  column: {
    grid: 'grid-cols-[min(14rem,calc((var(--height)-12rem)*2/3))_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-x-9 pl-7',
    cover: 'mt-7',
    name: 'text-[2.375rem] leading-[1.04]',
  },
  letterhead: {
    grid: 'grid-cols-[10rem_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-x-7 pl-8',
    cover: 'mb-6 mt-8 self-start',
    name: 'text-[2.75rem] leading-none',
  },
  overhang: {
    grid: 'grid-cols-[min(14.5rem,calc((var(--height)-3rem)*2/3))_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-x-8',
    sheet: 'left-20',
    cover: 'self-center',
    name: 'text-[2.375rem] leading-[1.04]',
  },
}

/** Names from here on would take the largest look for themselves. */
const LONG_NAME = 36

export const nameClass = (look: DialogLook, title: string) =>
  cn(
    'display [overflow-wrap:anywhere]',
    frames[look].name,
    look === 'letterhead' && title.length > LONG_NAME && 'text-[2.125rem] leading-[1.04]',
  )

/** A part that scrolls by itself and fades out at the bottom. */
export const scroller =
  'min-h-0 overflow-y-auto overscroll-contain mask-b-from-[calc(100%-2rem)] mask-b-to-100%'
/** The same beside a cover, with room for the outlines that reach over its left edge. */
export const indented = `-ml-3 pl-3 ${scroller}`

export type LookProps = { page: TitlePage; title: Peeked; onStashed: () => void }

export const tagsOf = ({ card }: TitlePage) => [...card.genres, ...card.themes].slice(0, 5)
export const firstFacts = (page: TitlePage) => factsOf(page).slice(0, 9)

export function Line(props: { page: TitlePage; class?: string }) {
  const line = createMemo(() => {
    const { media, releasedOn, credits } = props.page.card
    return [mediaLabel[media], releasedOn && formatDate(releasedOn), credits[0]].filter(Boolean)
  })
  return <p class={['text-sm text-muted', props.class]}>{line().join(' · ')}</p>
}

export function Name(props: { page: TitlePage; look: DialogLook; class: string }) {
  const card = () => props.page.card
  return (
    <>
      <h2 class={[nameClass(props.look, card().title), props.class]}>{card().title}</h2>
      <Show when={card().originalTitle && card().originalTitle !== card().title}>
        <p class="mt-1.5 text-muted">{card().originalTitle}</p>
      </Show>
    </>
  )
}

export function Story(props: { page: TitlePage; class: string }) {
  return (
    <Show when={props.page.detail?.story ?? props.page.card.synopsis}>
      {(story) => <p class={['whitespace-pre-line leading-relaxed', props.class]}>{story()}</p>}
    </Show>
  )
}

export function Status(props: { page: TitlePage; class?: string }) {
  return (
    <StatusLine
      media={props.page.card.media}
      status={props.page.card.status}
      entry={props.page.entry}
      class={props.class}
    />
  )
}

export function Actions(props: LookProps & { class?: string }) {
  return (
    <StatusActions
      item={trackable(props.page, props.title)}
      onChanged={(status) => status === 'stashed' && props.onStashed()}
      class={props.class}
    />
  )
}

/** What can be done with a title and its status, below its cover. */
export function UnderCover(props: LookProps) {
  return (
    <div class="spread-page row-start-2 pt-1">
      <Status page={props.page} class="mt-3 justify-center text-[0.8125rem]" />
      <Actions
        {...props}
        class="mt-3 *:h-9 *:flex-auto *:gap-1.5 *:px-2.5 *:text-[0.8125rem] *:first:basis-full *:first:text-sm"
      />
    </div>
  )
}
