import { createMemo, For, Show } from 'solid-js'
import type { RatingSource, TitlePage } from '~/api/types'

const names: Record<RatingSource, string> = {
  kronoir: 'Kronoir',
  myanimelist: 'MyAnimeList',
  tmdb: 'TMDB',
  imdb: 'IMDb',
  rottentomatoes: 'Rotten Tomatoes',
  metacritic: 'Metacritic',
  igdb: 'IGDB',
  steam: 'Steam',
}

export const ratingSourceName = (source: RatingSource) => names[source]

const providers = { anime: 'myanimelist', tv: 'tmdb', movie: 'tmdb', game: 'igdb' } as const

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })

type Rating = { source: RatingSource; value: string; unit: string; note: string | null }

export function ratingsOf(page: TitlePage): Rating[] {
  const { card } = page
  const ratings: Rating[] = []
  if (card.score !== null) {
    ratings.push({
      source: providers[card.media],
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
      note: `${card.steam.label}, ${compact.format(card.steam.total)} reviews`,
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
            <div>
              <dt class="text-[0.8125rem] text-muted">{names[rating.source]}</dt>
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
