import { createMemo, For, Show } from 'solid-js'
import type { RatingSource, TitlePage } from '~/api/types'
import { providerOf, RatingBadge, ratingSources } from '~/components/rating-badge'
import { steamVerdict } from '~/lib/steam'

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })

type Rating = { source: RatingSource; value: string; unit: string; note: string | null }

export function ratingsOf(page: TitlePage): Rating[] {
  const { card } = page
  const ratings: Rating[] = []
  const own = page.entry?.review?.rating
  if (own) ratings.push({ source: 'kronoir', value: String(own), unit: '/5', note: null })
  if (card.score !== null) {
    ratings.push({
      source: providerOf[card.media],
      value: card.score.toFixed(1),
      unit: '/10',
      note: card.votes ? `${compact.format(card.votes)} ratings` : null,
    })
  }
  for (const rating of page.externalRatings) {
    ratings.push({
      source: rating.source,
      value: rating.value,
      unit: rating.source === 'rottentomatoes' ? '%' : `/${rating.scale}`,
      note: rating.votes ? `${compact.format(rating.votes)} ratings` : null,
    })
  }
  if (card.steam && card.steam.percent !== null) {
    ratings.push({
      source: 'steam',
      value: String(card.steam.percent),
      unit: '%',
      note: steamVerdict(card.steam),
    })
  }
  return ratings
}

export function Ratings(props: { page: TitlePage; class?: string }) {
  const ratings = createMemo(() => ratingsOf(props.page))
  return (
    <Show when={ratings().length > 0}>
      <dl class={['flex flex-wrap gap-x-9 gap-y-5', props.class]}>
        <For each={ratings()}>
          {(rating) => (
            <div class="grid grid-cols-[auto_1fr] items-start gap-x-3">
              <RatingBadge source={rating.source} class="row-span-2 mt-0.5" />
              <dt class="text-[0.8125rem] leading-tight text-muted">
                {rating.source === 'kronoir' ? 'Your rating' : ratingSources[rating.source].name}
              </dt>
              <dd class="mt-1">
                <span class="display figures text-3xl">{rating.value}</span>
                <span class="ml-0.5 text-sm text-muted">{rating.unit}</span>
                <Show when={rating.note}>
                  <span class="block text-xs text-muted">{rating.note}</span>
                </Show>
              </dd>
            </div>
          )}
        </For>
      </dl>
    </Show>
  )
}
