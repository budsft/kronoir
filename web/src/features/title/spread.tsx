import { Dynamic, type JSX } from '@solidjs/web'
import { useQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import { createSignal, onSettled, Show } from 'solid-js'
import { titleQuery } from '~/api/queries'
import type { DialogLook } from '~/api/types'
import { Async, Skeleton } from '~/components/shell/page'
import { buttonVariants } from '~/components/ui/button'
import { CloseButton } from '~/components/ui/dialog'
import { Scroll } from '~/components/ui/scroll'
import { CoverPicker } from './cover-picker'
import { Details } from './details'
import { Facts, Tags } from './facts'
import { Links } from './links'
import { PackingCover } from './packing-cover'
import { closePeek, unfold, type Peeked } from './peek-state'
import { playBodies, playFrames } from './play/looks'
import { Scores } from './ratings'
import {
  Actions,
  fading,
  firstFacts,
  frames,
  indented,
  Line,
  Name,
  nameClass,
  Status,
  Story,
  tagsOf,
  UnderCover,
  type LookProps,
} from './spread-parts'

type SpreadProps = {
  title: Peeked
  look: DialogLook
  /** A game that is or was played has its own way to fill each look. */
  played: boolean
}

/** A title as a dialog that unfolds from its cover. */
export function Spread(props: SpreadProps) {
  let frame!: HTMLDivElement
  let cover!: HTMLDivElement
  const [packing, setPacking] = createSignal(false)
  const parts = () => (props.played ? playFrames : frames)[props.look]
  onSettled(() => unfold(frame.parentElement!, cover))
  return (
    <div
      ref={(element) => (frame = element)}
      class={['relative isolate grid', props.played ? 'min-h-0 flex-1' : 'h-full', parts().grid]}
      style={{ '--tint': props.title.tint ?? 'oklch(0.6 0 0)' }}
    >
      <div
        class={['absolute inset-0 -z-10 overflow-hidden rounded-xl bg-raised shadow-float', parts().sheet]}
        aria-hidden="true"
      >
        <div class="h-80 bg-tint-fade [--tint-end:var(--raised)]" />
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
      <div ref={(element) => (cover = element)} class={parts().cover}>
        <PackingCover
          card={{
            title: props.title.title,
            imageUrl: props.title.imageUrl ?? null,
            tint: props.title.tint ?? null,
          }}
          packing={packing()}
          onPacked={() => setPacking(false)}
          class={
            parts().full ? 'h-full [&_.packing-cover]:h-full [&_.packing-cover]:rounded-none' : undefined
          }
        >
          <Show when={props.title.media === 'game'}>
            <CoverPicker game={props.title.id} title={props.title.title} />
          </Show>
        </PackingCover>
      </div>
      <Async
        problem="This title could not be loaded"
        fallback={<Waiting title={props.title.title} look={props.look} />}
      >
        <Loaded {...props} onStashed={() => setPacking(true)} />
      </Async>
    </div>
  )
}

const bodies: Record<DialogLook, (props: LookProps) => JSX.Element> = {
  wide: Wide,
  column: Column,
  letterhead: Letterhead,
  overhang: Overhang,
}

function Loaded(props: SpreadProps & { onStashed: () => void }) {
  const query = useQuery(() => titleQuery(props.title.media, props.title.id))
  return (
    <Show when={query.data}>
      {(page) => (
        <Dynamic
          component={(props.played ? playBodies : bodies)[props.look]}
          page={page()}
          title={props.title}
          onStashed={props.onStashed}
        />
      )}
    </Show>
  )
}

/** Only as high as the text needs. The cover fills one end, the facts the other. */
function Wide(props: LookProps) {
  return (
    <>
      <div class="spread-page flex min-h-0 flex-col">
        <Scroll class="flex-1" inner={`px-7 pb-6 pt-6 ${fading}`}>
          <Line page={props.page} class="max-lg:pr-16" />
          <Name page={props.page} look="wide" class="mt-2 max-lg:pr-14" />
          <Tags tags={tagsOf(props.page)} class="mt-2" />
          <Scores page={props.page} class="mt-5 gap-x-4" />
          <Details page={props.page} />
          <Story page={props.page} class="mt-5" />
        </Scroll>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-7 pb-5 pt-1.5">
          <Actions {...props} />
          <Status page={props.page} class="lg:hidden" />
        </div>
      </div>
      <div class="spread-page flex min-h-0 flex-col rounded-r-xl border-l bg-wash max-lg:hidden">
        <Scroll class="mt-13 flex-1" inner={`px-6 pb-6 ${fading}`}>
          <Facts facts={firstFacts(props.page)} dense />
          <Links page={props.page} class="mt-3" />
        </Scroll>
        <Status page={props.page} class="mb-5 mt-1.5 h-10 px-6 text-[0.8125rem]" />
      </div>
    </>
  )
}

/** What can be done with a title is below its cover, and what is known beside it. */
function Column(props: LookProps) {
  return (
    <>
      <UnderCover {...props} />
      <Scroll class="spread-page col-start-2 row-span-2 row-start-1" inner={`pb-8 pr-8 pt-7 ${indented}`}>
        <Line page={props.page} class="pr-14" />
        <Name page={props.page} look="column" class="mt-2.5 pr-12" />
        <Tags tags={tagsOf(props.page)} class="mt-2.5" />
        <Scores page={props.page} class="mt-6" />
        <Details page={props.page} />
        <Story page={props.page} class="mt-6" />
        <Facts facts={firstFacts(props.page)} class="mt-6 border-t" />
        <Links page={props.page} class="mt-5" />
      </Scroll>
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
      <Scroll
        class="spread-page col-span-2"
        inner={`grid grid-cols-[minmax(0,1fr)_17rem] content-start gap-x-10 pb-8 pr-8 pt-1 ${indented}`}
      >
        <div class="[&>:first-child]:mt-0">
          <Details page={props.page} />
          <Story page={props.page} class="mt-6" />
        </div>
        <div>
          <Facts facts={firstFacts(props.page)} dense class="border-y" />
          <Links page={props.page} class="mt-4" />
        </div>
      </Scroll>
    </>
  )
}

/** The cover lies on the edge of the page, and a part of it beside the page. */
function Overhang(props: LookProps) {
  return (
    <div class="spread-page flex min-h-0 flex-col">
      <Scroll class="flex-1" inner={`pb-8 pr-8 pt-7 ${indented}`}>
        <Line page={props.page} class="pr-14" />
        <Name page={props.page} look="overhang" class="mt-2.5 pr-12" />
        <Tags tags={tagsOf(props.page)} class="mt-2.5" />
        <Scores page={props.page} class="mt-6" />
        <Details page={props.page} />
        <Story page={props.page} class="mt-6" />
        <Facts facts={firstFacts(props.page)} class="mt-6 border-t" />
        <Links page={props.page} class="mt-5" />
      </Scroll>
      <div class="flex flex-wrap items-center justify-between gap-3 pb-6 pr-8 pt-2">
        <Actions {...props} />
        <Status page={props.page} />
      </div>
    </div>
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
