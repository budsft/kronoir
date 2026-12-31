import { Show } from 'solid-js'
import type { TitlePage } from '~/api/types'
import { ActivityPeek } from '~/features/activity/activity-peek'
import type { Peeked } from './peek-state'
import { Review } from './review'

/** What can be known before the title is loaded, as far as actions need it. */
export const trackable = (page: TitlePage, title: Peeked) => ({
  ...page.card,
  releasedOn: title.releasedOn ?? page.card.releasedOn,
  seasonNumber: title.seasonNumber ?? null,
})

/** A review, once the title is completed, in the sizes of a dialog. */
export function OwnReview(props: { page: TitlePage; class?: string }) {
  const card = () => props.page.card
  return (
    <Show when={card().status === 'finished' || card().status === 'dropped'}>
      <section class={props.class} aria-label="Your review">
        <Review
          media={card().media}
          id={card().id}
          title={card().title}
          review={props.page.entry?.review ?? null}
          compact
        />
      </section>
    </Show>
  )
}

/** The owner's own part of a title: a review, and play time if it has one. */
export function Details(props: { page: TitlePage }) {
  return (
    <>
      <OwnReview page={props.page} class="mt-7" />
      <Show when={props.page.card.activity}>
        {(activity) => (
          <div class="mt-7">
            <ActivityPeek summary={activity()} game={props.page.card.id} />
          </div>
        )}
      </Show>
    </>
  )
}
