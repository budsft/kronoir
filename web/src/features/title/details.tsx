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

/** The owner's own part of a title: a review once it is completed, and play time. */
export function Details(props: { page: TitlePage }) {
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
