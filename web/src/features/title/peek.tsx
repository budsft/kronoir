import { useQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import { createMemo, createSignal, Show } from 'solid-js'
import { titleQuery } from '~/api/queries'
import type { TitlePage } from '~/api/types'
import { Async, Skeleton } from '~/components/shell/page'
import { StatusActions, StatusLine } from '~/components/status-actions'
import { Tinted } from '~/components/tinted'
import { buttonVariants } from '~/components/ui/button'
import { CloseButton, Dialog, DialogContent } from '~/components/ui/dialog'
import { ActivityPeek } from '~/features/activity/activity-peek'
import { mediaLabel } from '~/lib/media'
import { Facts, factsOf, Tags } from './facts'
import { Links } from './links'
import { PackingCover } from './packing-cover'
import { closePeek, peeked, type Peeked } from './peek-state'
import { Ratings } from './ratings'
import { Review } from './review'

/** A title at a glance, in a panel beside the page it was opened from. */
export function Peek() {
  return (
    <Dialog open={peeked() !== null} onOpenChange={(open) => !open && closePeek()}>
      <DialogContent variant="panel" hideTitle title={peeked()?.title ?? 'Title'}>
        <Show when={peeked()}>
          {(title) => (
            <Async problem="This title could not be loaded" fallback={<PeekSkeleton title={title().title} />}>
              <LoadedPeek title={title()} />
            </Async>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function LoadedPeek(props: { title: Peeked }) {
  const query = useQuery(() => titleQuery(props.title.media, props.title.id))
  return <Show when={query.data}>{(page) => <PeekBody page={page()} title={props.title} />}</Show>
}

function PeekBody(props: { page: TitlePage; title: Peeked }) {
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
          item={{
            ...card(),
            releasedOn: props.title.releasedOn ?? card().releasedOn,
            seasonNumber: props.title.seasonNumber ?? null,
          }}
          onChanged={(status) => setPacking(status === 'stashed')}
        />
        <Show when={card().status === 'finished' || card().status === 'dropped'}>
          <section class="mt-8" aria-label="Your review">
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
            <div class="mt-8">
              <ActivityPeek summary={activity()} game={card().id} />
            </div>
          )}
        </Show>
        <Ratings page={props.page} class="mt-8" />
        <Show when={props.page.detail?.story ?? card().synopsis}>
          {(story) => <p class="mt-7 line-clamp-6 leading-relaxed">{story()}</p>}
        </Show>
        <Facts facts={facts()} class="mt-6 border-y" />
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

function PeekSkeleton(props: { title: string }) {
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
