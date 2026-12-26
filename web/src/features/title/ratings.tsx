import { createMemo, For, Show } from 'solid-js'
import type { RatingSource, TitlePage } from '~/api/types'
import { providerOf, RatingBadge, ratingSources } from '~/components/rating-badge'
import { cn } from '~/lib/cn'
import { steamVerdict } from '~/lib/steam'

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })

type Rating = { source: RatingSource; value: string; unit: string; note: string | null }

function ratingsOf(page: TitlePage): Rating[] {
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

const nameOf = (source: RatingSource) => (source === 'kronoir' ? 'Your rating' : ratingSources[source].name)

export function Ratings(props: { page: TitlePage; class?: string }) {
  const ratings = createMemo(() => ratingsOf(props.page))
  return (
    <Show when={ratings().length > 0}>
      <dl class={['flex flex-wrap gap-x-9 gap-y-5', props.class]}>
        <For each={ratings()}>
          {(rating) => (
            <div class="grid grid-cols-[auto_1fr] items-start gap-x-3">
              <RatingBadge source={rating.source} class="row-span-2 mt-0.5" />
              <dt class="text-[0.8125rem] leading-tight text-muted">{nameOf(rating.source)}</dt>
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

/** The same in one line, where the badge alone says whose a score is. */
export function Scores(props: { page: TitlePage; class?: string }) {
  const ratings = createMemo(() => ratingsOf(props.page))
  return (
    <Show when={ratings().length > 0}>
      <dl class={cn('flex flex-wrap gap-x-6 gap-y-3', props.class)}>
        <For each={ratings()}>
          {(rating) => (
            <div class="flex items-center gap-2">
              <dt>
                <RatingBadge source={rating.source} class="flex" />
                <span class="sr-only">{nameOf(rating.source)}</span>
              </dt>
              <dd title={rating.note ?? undefined}>
                <span class="display figures text-[1.375rem]">{rating.value}</span>
                <span class="ml-0.5 text-sm text-muted">{rating.unit}</span>
              </dd>
            </div>
          )}
        </For>
      </dl>
    </Show>
  )
}
