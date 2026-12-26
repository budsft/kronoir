import { useQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import { createMemo, createSignal, Match, onSettled, Show, Switch } from 'solid-js'
import { titleQuery } from '~/api/queries'
import type { DialogLook, TitlePage } from '~/api/types'
import { Async, Skeleton } from '~/components/shell/page'
import { StatusActions, StatusLine } from '~/components/status-actions'
import { buttonVariants } from '~/components/ui/button'
import { CloseButton } from '~/components/ui/dialog'
import { cn } from '~/lib/cn'
import { formatDate } from '~/lib/dates'
import { mediaLabel } from '~/lib/media'
import { Details, trackable } from './details'
import { Facts, factsOf, Tags } from './facts'
import { Links } from './links'
import { PackingCover } from './packing-cover'
import { closePeek, unfold, type Peeked } from './peek-state'
import { Scores } from './ratings'

/**
 * What the looks of the dialog differ in before the title is loaded: the grid,
 * where the cover stands in it, and how large the name is. The cover comes
 * first and takes the first cell, and what is loaded fills the others.
 */
const frames: Record<DialogLook, { grid: string; sheet?: string; cover: string; name: string }> = {
  wide: {
    grid: 'grid-cols-[calc(var(--height)*2/3)_minmax(0,1fr)_16rem] grid-rows-[minmax(0,1fr)] max-lg:grid-cols-[calc(var(--height)*0.6)_minmax(0,1fr)]',
    cover: 'overflow-hidden rounded-l-xl bg-tint',
    name: 'text-[2rem] leading-[1.06]',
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

/** Names from here on would take the letterhead for themselves. */
const LONG_NAME = 36

const nameClass = (look: DialogLook, title: string) =>
  cn(
    'display [overflow-wrap:anywhere]',
    frames[look].name,
    look === 'letterhead' && title.length > LONG_NAME && 'text-[2.125rem] leading-[1.04]',
  )

/** A part that scrolls by itself and fades out at the bottom. */
const scroller = 'min-h-0 overflow-y-auto overscroll-contain mask-b-from-[calc(100%-2rem)] mask-b-to-100%'
/** The same beside a cover, with room for the outlines that reach over its left edge. */
const indented = `-ml-3 pl-3 ${scroller}`

/** A title as a dialog that unfolds from its cover. */
export function Spread(props: { title: Peeked; look: DialogLook }) {
  let frame!: HTMLDivElement
  let cover!: HTMLDivElement
  const [packing, setPacking] = createSignal(false)
  onSettled(() => unfold(frame.parentElement!, cover))
  return (
    <div
      ref={(element) => (frame = element)}
      class={['relative isolate grid h-full', frames[props.look].grid]}
      style={{ '--tint': props.title.tint ?? 'oklch(0.6 0 0)' }}
    >
      <div
        class={[
          'absolute inset-0 -z-10 overflow-hidden rounded-xl bg-raised shadow-float',
          frames[props.look].sheet,
        ]}
        aria-hidden="true"
      >
        <div class="h-80 bg-tint-fade [--tint-end:var(--raised)]" />
      </div>
      <div ref={(element) => (cover = element)} class={frames[props.look].cover}>
        <PackingCover
          card={{
            title: props.title.title,
            imageUrl: props.title.imageUrl ?? null,
            tint: props.title.tint ?? null,
          }}
          packing={packing()}
          onPacked={() => setPacking(false)}
          class={
            props.look === 'wide'
              ? 'h-full [&_.packing-cover]:h-full [&_.packing-cover]:rounded-none'
              : undefined
          }
        />
      </div>
      {/* Closing comes first, because the first button gets the focus. */}
      <div class="spread-page absolute right-3 top-3 z-10 flex flex-row-reverse">
        <CloseButton />
        <Link
          to="/$media/$id"
          params={{ media: props.title.media, id: String(props.title.id) }}
          class={buttonVariants({ variant: 'ghost', size: 'icon' })}
          aria-label="Open the full page"
          title="Open the full page"
          onClick={() => closePeek()}
        >
          <i class="icon-[lucide--maximize-2] size-4" aria-hidden="true" />
        </Link>
      </div>
      <Async
        problem="This title could not be loaded"
        fallback={<Waiting title={props.title.title} look={props.look} />}
      >
        <Loaded title={props.title} look={props.look} onStashed={() => setPacking(true)} />
      </Async>
    </div>
  )
}

function Loaded(props: { title: Peeked; look: DialogLook; onStashed: () => void }) {
  const query = useQuery(() => titleQuery(props.title.media, props.title.id))
  return (
    <Show when={query.data}>
      {(page) => (
        <Switch>
          <Match when={props.look === 'wide'}>
            <Wide page={page()} title={props.title} onStashed={props.onStashed} />
          </Match>
          <Match when={props.look === 'column'}>
            <Column page={page()} title={props.title} onStashed={props.onStashed} />
          </Match>
          <Match when={props.look === 'letterhead'}>
            <Letterhead page={page()} title={props.title} onStashed={props.onStashed} />
          </Match>
          <Match when={props.look === 'overhang'}>
            <Overhang page={page()} title={props.title} onStashed={props.onStashed} />
          </Match>
        </Switch>
      )}
    </Show>
  )
}

type LookProps = { page: TitlePage; title: Peeked; onStashed: () => void }

/** Only as high as the text needs. The cover fills one end, the facts the other. */
function Wide(props: LookProps) {
  return (
    <>
      <div class="spread-page flex min-h-0 flex-col">
        <div class={['flex-1 px-7 pb-6 pt-6', scroller]}>
          <Line page={props.page} class="max-lg:pr-16" />
          <Name page={props.page} look="wide" class="mt-2 max-lg:pr-14" />
          <Tags tags={tagsOf(props.page)} class="mt-2" />
          <Scores page={props.page} class="mt-5 gap-x-4" />
          <Details page={props.page} />
          <Story page={props.page} class="mt-5" />
        </div>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-7 pb-5 pt-1.5">
          <Actions {...props} />
          <Status page={props.page} class="lg:hidden" />
        </div>
      </div>
      <div class="spread-page flex min-h-0 flex-col rounded-r-xl border-l bg-wash max-lg:hidden">
        <div class={['mt-13 flex-1 px-6 pb-6', scroller]}>
          <Facts facts={firstFacts(props.page)} dense />
          <Links page={props.page} class="mt-3" />
        </div>
        <Status page={props.page} class="mb-5 mt-1.5 h-10 px-6 text-[0.8125rem]" />
      </div>
    </>
  )
}

/** What can be done with a title is below its cover, and what is known beside it. */
function Column(props: LookProps) {
  return (
    <>
      <div class="spread-page row-start-2">
        <Status page={props.page} class="mt-4 justify-center text-[0.8125rem]" />
        <Actions
          {...props}
          class="mt-3 *:h-9 *:flex-auto *:gap-1.5 *:px-2.5 *:text-[0.8125rem] *:first:basis-full *:first:text-sm"
        />
      </div>
      <div class={['spread-page col-start-2 row-span-2 row-start-1 pb-8 pr-8 pt-7', indented]}>
        <Line page={props.page} class="pr-14" />
        <Name page={props.page} look="column" class="mt-2.5 pr-12" />
        <Tags tags={tagsOf(props.page)} class="mt-2.5" />
        <Scores page={props.page} class="mt-6" />
        <Details page={props.page} />
        <Story page={props.page} class="mt-6" />
        <Facts facts={firstFacts(props.page)} class="mt-6 border-t" />
        <Links page={props.page} class="mt-5" />
      </div>
    </>
  )
}

/** The name leads, with the cover as a stamp beside it. */
function Letterhead(props: LookProps) {
  return (
    <>
      <div class="spread-page flex min-w-0 flex-col pb-6 pr-8 pt-8">
        <Line page={props.page} class="pr-14" />
        <Name page={props.page} look="letterhead" class="mt-2 pr-8" />
        <Tags tags={tagsOf(props.page)} class="mt-2.5" />
        <Scores page={props.page} class="mt-4" />
        <div class="mt-auto flex flex-wrap items-center justify-between gap-x-6 gap-y-3 pt-5">
          <Actions {...props} />
          <Status page={props.page} />
        </div>
      </div>
      <div
        class={[
          'spread-page col-span-2 grid grid-cols-[minmax(0,1fr)_17rem] content-start gap-x-10 pb-8 pr-8 pt-1',
          indented,
        ]}
      >
        <div class="[&>:first-child]:mt-0">
          <Details page={props.page} />
          <Story page={props.page} class="mt-6" />
        </div>
        <div>
          <Facts facts={firstFacts(props.page)} dense class="border-y" />
          <Links page={props.page} class="mt-4" />
        </div>
      </div>
    </>
  )
}

/** The cover lies on the edge of the page, and a part of it beside the page. */
function Overhang(props: LookProps) {
  return (
    <div class="spread-page flex min-h-0 flex-col">
      <div class={['flex-1 pb-8 pr-8 pt-7', indented]}>
        <Line page={props.page} class="pr-14" />
        <Name page={props.page} look="overhang" class="mt-2.5 pr-12" />
        <Tags tags={tagsOf(props.page)} class="mt-2.5" />
        <Scores page={props.page} class="mt-6" />
        <Details page={props.page} />
        <Story page={props.page} class="mt-6" />
        <Facts facts={firstFacts(props.page)} class="mt-6 border-t" />
        <Links page={props.page} class="mt-5" />
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3 pb-6 pr-8 pt-2">
        <Actions {...props} />
        <Status page={props.page} />
      </div>
    </div>
  )
}

const tagsOf = ({ card }: TitlePage) => [...card.genres, ...card.themes].slice(0, 5)
const firstFacts = (page: TitlePage) => factsOf(page).slice(0, 9)

function Line(props: { page: TitlePage; class?: string }) {
  const line = createMemo(() => {
    const { media, releasedOn, credits } = props.page.card
    return [mediaLabel[media], releasedOn && formatDate(releasedOn), credits[0]].filter(Boolean)
  })
  return <p class={['text-sm text-muted', props.class]}>{line().join(' · ')}</p>
}

function Name(props: { page: TitlePage; look: DialogLook; class: string }) {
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

function Story(props: { page: TitlePage; class: string }) {
  return (
    <Show when={props.page.detail?.story ?? props.page.card.synopsis}>
      {(story) => <p class={['whitespace-pre-line leading-relaxed', props.class]}>{story()}</p>}
    </Show>
  )
}

function Status(props: { page: TitlePage; class?: string }) {
  return (
    <StatusLine
      media={props.page.card.media}
      status={props.page.card.status}
      entry={props.page.entry}
      class={props.class}
    />
  )
}

function Actions(props: LookProps & { class?: string }) {
  return (
    <StatusActions
      item={trackable(props.page, props.title)}
      onChanged={(status) => status === 'stashed' && props.onStashed()}
      class={props.class}
    />
  )
}

function Waiting(props: { title: string; look: DialogLook }) {
  return (
    <div
      class={['spread-page pr-14 pt-8', { 'pl-7': props.look === 'wide' }]}
      role="status"
      aria-label={`Loading ${props.title}`}
    >
      <Skeleton class="h-4 w-44 rounded-full" />
      <h2 class={['mt-3', nameClass(props.look, props.title)]}>{props.title}</h2>
      <Skeleton class="mt-7 h-9 w-72" />
      <Skeleton class="mt-6 h-24" />
    </div>
  )
}
