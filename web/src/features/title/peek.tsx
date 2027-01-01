import { useQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import { createMemo, createSignal, onCleanup, Show } from 'solid-js'
import { titleQuery } from '~/api/queries'
import type { TitlePage } from '~/api/types'
import { Async, Skeleton } from '~/components/shell/page'
import { StatusActions, StatusLine } from '~/components/status-actions'
import { Tinted } from '~/components/tinted'
import { buttonVariants } from '~/components/ui/button'
import { CloseButton, Dialog, DialogContent } from '~/components/ui/dialog'
import { Scroll } from '~/components/ui/scroll'
import { mediaLabel } from '~/lib/media'
import { createMediaQuery } from '~/lib/media-query'
import { settings } from '~/lib/session'
import { CoverPicker } from './cover-picker'
import { Details, trackable } from './details'
import { Facts, factsOf, Tags } from './facts'
import { Links } from './links'
import { PackingCover } from './packing-cover'
import { closePeek, isPlayed, peekClosed, peeked, type Peeked } from './peek-state'
import { Ratings } from './ratings'
import { Spread } from './spread'

/** A title at a glance over the page it was opened from: a dialog, or a panel at the side. */
export function Peek() {
  const roomy = createMediaQuery('(min-width: 52rem)')
  /** The look of the dialog, if it is one. */
  const look = createMemo(() => {
    const { details, dialog } = settings().layout
    return roomy() && details === 'dialog' ? dialog : undefined
  })
  // Kept while the dialog closes, so that it does not empty on its way out.
  const title = createMemo<Peeked | undefined>((previous) => peeked() ?? previous)
  const played = createMemo(() => isPlayed(title()))
  return (
    <Dialog open={peeked() !== null} onOpenChange={(open) => !open && closePeek()}>
      <DialogContent
        variant={look() ? 'spread' : 'panel'}
        data-look={look()}
        data-played={look() && played() ? '' : undefined}
        hideTitle
        title={title()?.title ?? 'Title'}
        initialFocus={look() ? undefined : '[data-scrolls]'}
      >
        <Closing />
        <Show when={title()}>
          {(shown) => (
            <Show
              when={look()}
              fallback={
                <Scroll inner="outline-none">
                  <Panel title={shown()} />
                </Scroll>
              }
            >
              {(look) => <Spread title={shown()} look={look()} played={played()} />}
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
          >
            <Show when={card().media === 'game'}>
              <CoverPicker game={card().id} title={card().title} below />
            </Show>
          </PackingCover>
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
