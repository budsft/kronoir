import { useQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import { createMemo, createSignal, onCleanup, onSettled, Show } from 'solid-js'
import { titleQuery } from '~/api/queries'
import type { TitlePage } from '~/api/types'
import { Async, Skeleton } from '~/components/shell/page'
import { StatusActions, StatusLine } from '~/components/status-actions'
import { Tinted } from '~/components/tinted'
import { buttonVariants } from '~/components/ui/button'
import { CloseButton, Dialog, DialogContent } from '~/components/ui/dialog'
import { ActivityPeek } from '~/features/activity/activity-peek'
import { formatDate } from '~/lib/dates'
import { mediaLabel } from '~/lib/media'
import { createMediaQuery } from '~/lib/media-query'
import { settings } from '~/lib/session'
import { Facts, factsOf, Tags } from './facts'
import { Links } from './links'
import { PackingCover } from './packing-cover'
import { closePeek, peekClosed, peeked, unfold, type Peeked } from './peek-state'
import { Ratings } from './ratings'
import { Review } from './review'

/** A title at a glance over the page it was opened from: a dialog, or a panel at the side. */
export function Peek() {
  const roomy = createMediaQuery('(min-width: 52rem)')
  const spread = createMemo(() => roomy() && settings().layout.details === 'dialog')
  // Kept while the dialog closes, so that it does not empty on its way out.
  const title = createMemo<Peeked | undefined>((previous) => peeked() ?? previous)
  return (
    <Dialog open={peeked() !== null} onOpenChange={(open) => !open && closePeek()}>
      <DialogContent variant={spread() ? 'spread' : 'panel'} hideTitle title={title()?.title ?? 'Title'}>
        <Closing />
        <Show when={title()}>
          {(shown) => (
            <Show when={spread()} fallback={<Panel title={shown()} />}>
              <Spread title={shown()} />
            </Show>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}

/** Lives as long as the dialog is on the screen, which outlasts its being open. */
function Closing() {
  onCleanup(peekClosed)
  return null
}

/** What can be known before the title is loaded, as far as actions need it. */
const trackable = (page: TitlePage, title: Peeked) => ({
  ...page.card,
  releasedOn: title.releasedOn ?? page.card.releasedOn,
  seasonNumber: title.seasonNumber ?? null,
})

function Spread(props: { title: Peeked }) {
  let sheet!: HTMLDivElement
  let art!: HTMLDivElement
  const [packing, setPacking] = createSignal(false)
  onSettled(() => unfold(sheet.parentElement!, art))
  return (
    <div
      ref={(element) => (sheet = element)}
      class="grid h-full grid-cols-[calc(var(--height)*2/3)_minmax(0,1fr)] max-lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
    >
      <div
        ref={(element) => (art = element)}
        class="relative h-full overflow-hidden bg-tint"
        style={{ '--tint': props.title.tint ?? 'oklch(0.6 0 0)' }}
      >
        <PackingCover
          card={{
            title: props.title.title,
            imageUrl: props.title.imageUrl ?? null,
            tint: props.title.tint ?? null,
          }}
          packing={packing()}
          onPacked={() => setPacking(false)}
          class="h-full [&_.packing-cover]:h-full [&_.packing-cover]:rounded-none"
        />
      </div>
      <div class="spread-page relative flex min-h-0 flex-col">
        <span
          class="pointer-events-none absolute inset-x-0 top-0 h-72 bg-tint-fade [--tint-end:var(--raised)]"
          style={{ '--tint': props.title.tint ?? 'oklch(0.6 0 0)' }}
          aria-hidden="true"
        />
        <CloseButton class="absolute right-4 top-4 z-10" />
        <Async
          problem="This title could not be loaded"
          fallback={<SpreadSkeleton title={props.title.title} />}
        >
          <SpreadPage title={props.title} onStashed={() => setPacking(true)} />
        </Async>
      </div>
    </div>
  )
}

function SpreadPage(props: { title: Peeked; onStashed: () => void }) {
  const query = useQuery(() => titleQuery(props.title.media, props.title.id))
  return (
    <Show when={query.data}>
      {(page) => {
        const card = () => page().card
        const facts = createMemo(() => factsOf(page()).slice(0, 9))
        const line = createMemo(() =>
          [
            mediaLabel[card().media],
            card().releasedOn && formatDate(card().releasedOn!),
            card().credits[0],
          ].filter(Boolean),
        )
        return (
          <>
            <div class="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-8 py-7 mask-b-from-[calc(100%-2rem)] mask-b-to-100%">
              <p class="pr-10 text-sm text-muted">{line().join(' · ')}</p>
              <h2 class="display mt-3 pr-6 text-[2.375rem] leading-[1.04] [overflow-wrap:anywhere]">
                {card().title}
              </h2>
              <Show when={card().originalTitle && card().originalTitle !== card().title}>
                <p class="mt-2 text-muted">{card().originalTitle}</p>
              </Show>
              <Tags tags={[...card().genres, ...card().themes].slice(0, 5)} class="mt-3" />
              <Ratings page={page()} class="mt-6" />
              <Details page={page()} />
              <Show when={page().detail?.story ?? card().synopsis}>
                {(story) => <p class="mt-6 whitespace-pre-line leading-relaxed">{story()}</p>}
              </Show>
              <Facts facts={facts()} class="mt-6 border-t" />
              <Links page={page()} class="mt-5" />
            </div>
            <div class="relative px-8 pb-5 pt-2">
              <StatusLine media={card().media} status={card().status} entry={page().entry} />
              <div class="mt-3 flex flex-wrap items-center justify-between gap-3">
                <StatusActions
                  item={trackable(page(), props.title)}
                  onChanged={(status) => status === 'stashed' && props.onStashed()}
                />
                <Link
                  to="/$media/$id"
                  params={{ media: card().media, id: String(card().id) }}
                  class={buttonVariants({ variant: 'ghost', class: '-mr-3 px-3' })}
                  aria-label="Open the full page"
                  onClick={() => closePeek()}
                >
                  Full page
                  <i class="icon-[lucide--arrow-right] size-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </>
        )
      }}
    </Show>
  )
}

/** The owner's own part of a title: a review once it is completed, and play time. */
function Details(props: { page: TitlePage }) {
  const card = () => props.page.card
  return (
    <>
      <Show when={card().status === 'finished' || card().status === 'dropped'}>
        <section class="mt-7" aria-label="Your review">
          <Review
            media={card().media}
            id={card().id}
            title={card().title}
            review={props.page.entry?.review ?? null}
          />
        </section>
      </Show>
      <Show when={card().activity}>
        {(activity) => (
          <div class="mt-7">
            <ActivityPeek summary={activity()} game={card().id} />
          </div>
        )}
      </Show>
    </>
  )
}

function Panel(props: { title: Peeked }) {
  return (
    <Async problem="This title could not be loaded" fallback={<PanelSkeleton title={props.title.title} />}>
      <LoadedPanel title={props.title} />
    </Async>
  )
}

function LoadedPanel(props: { title: Peeked }) {
  const query = useQuery(() => titleQuery(props.title.media, props.title.id))
  return <Show when={query.data}>{(page) => <PanelBody page={page()} title={props.title} />}</Show>
}

function PanelBody(props: { page: TitlePage; title: Peeked }) {
  const card = () => props.page.card
  const facts = createMemo(() => factsOf(props.page).slice(0, 7))
  const [packing, setPacking] = createSignal(false)
  return (
    <>
      <Tinted tint={card().tint} class="px-6 pb-7 pt-5 [--tint-end:var(--raised)]">
        <div class="flex items-center justify-between">
          <p class="text-sm">{mediaLabel[card().media]}</p>
          <CloseButton class="-mr-2" />
        </div>
        <div class="mt-3 flex gap-5">
          <PackingCover
            card={card()}
            packing={packing()}
            onPacked={() => setPacking(false)}
            class="w-32 shrink-0 self-start sm:w-36"
          />
          <div class="min-w-0">
            <h2 class="display text-[1.875rem] leading-[1.06] [overflow-wrap:anywhere]">{card().title}</h2>
            <Show when={card().originalTitle && card().originalTitle !== card().title}>
              <p class="mt-2 text-sm text-muted">{card().originalTitle}</p>
            </Show>
            <Tags tags={[...card().genres, ...card().themes].slice(0, 4)} class="mt-3" />
            <StatusLine
              media={card().media}
              status={card().status}
              entry={props.page.entry}
              class="mt-4 font-medium"
            />
          </div>
        </div>
      </Tinted>
      <div class="px-6 pb-8">
        <StatusActions
          item={trackable(props.page, props.title)}
          onChanged={(status) => setPacking(status === 'stashed')}
        />
        <Details page={props.page} />
        <Ratings page={props.page} class="mt-7" />
        <Show when={props.page.detail?.story ?? card().synopsis}>
          {(story) => <p class="mt-7 line-clamp-6 leading-relaxed">{story()}</p>}
        </Show>
        <Facts facts={facts()} class="mt-6 border-t" />
        <Links page={props.page} class="mt-5" />
        <Link
          to="/$media/$id"
          params={{ media: card().media, id: String(card().id) }}
          class={buttonVariants({ variant: 'outline', class: 'mt-7 w-full' })}
          onClick={() => closePeek()}
        >
          Open the full page
          <i class="icon-[lucide--arrow-right] size-4" aria-hidden="true" />
        </Link>
      </div>
    </>
  )
}

function SpreadSkeleton(props: { title: string }) {
  return (
    <div class="relative px-8 pt-7" role="status" aria-label={`Loading ${props.title}`}>
      <Skeleton class="h-4 w-44 rounded-full" />
      <h2 class="display mt-3.5 pr-6 text-[2.375rem] leading-[1.04] [overflow-wrap:anywhere]">
        {props.title}
      </h2>
      <Skeleton class="mt-7 h-12 w-72" />
      <Skeleton class="mt-7 h-40" />
    </div>
  )
}

function PanelSkeleton(props: { title: string }) {
  return (
    <div class="p-6" role="status" aria-label={`Loading ${props.title}`}>
      <div class="mt-12 flex gap-5">
        <Skeleton class="aspect-[2/3] w-36" />
        <h2 class="display min-w-0 text-[1.875rem] leading-[1.06]">{props.title}</h2>
      </div>
      <Skeleton class="mt-8 h-10 w-52" />
      <Skeleton class="mt-8 h-40" />
    </div>
  )
}
