import type { JSX } from '@solidjs/web'
import { For, Show } from 'solid-js'
import type { TitlePage } from '~/api/types'
import { formatDate } from '~/lib/dates'

type Fact = { label: string; value: string }

const number = new Intl.NumberFormat()
const money = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
})

const runtime = (minutes: number) =>
  minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h ${minutes % 60 ? `${minutes % 60} min` : ''}`.trim()

const countries = new Intl.DisplayNames(undefined, { type: 'region' })

function countryName(code: string) {
  if (!/^[A-Z]{2}$/.test(code)) return code
  try {
    return countries.of(code) ?? code
  } catch {
    return code
  }
}

/** The facts worth showing for a medium, in reading order. */
export function factsOf(page: TitlePage): Fact[] {
  const { card, detail } = page
  const facts: Fact[] = []
  const add = (label: string, value: string | string[] | number | null | undefined) => {
    const text = Array.isArray(value) ? value.join(', ') : value
    if (text !== null && text !== undefined && text !== '') {
      facts.push({ label, value: typeof text === 'number' ? number.format(text) : text })
    }
  }
  const date = (value: string | null) => (value ? formatDate(value) : null)

  add(card.media === 'tv' ? 'First aired' : 'Released', date(card.releasedOn))
  if (card.media === 'anime') add('Ended', date(card.endedOn))
  if (card.media === 'tv') add('Last aired', date(card.endedOn))
  add('Status', card.airingStatus)
  if (!detail) return facts

  add('Studio', detail.studios)
  add('Network', detail.networks)
  add('Created by', detail.creators)
  add(detail.directors.length > 1 ? 'Directors' : 'Director', detail.directors)
  add('Developer', detail.developers)
  add('Publisher', detail.publishers)
  add('Producers', detail.producers)
  if (card.media !== 'game') add('Format', card.format)
  add('Source', detail.source)
  add('Seasons', detail.seasonCount)
  if (card.episodes !== null && card.media !== 'movie') add('Episodes', card.episodes)
  add(
    card.media === 'movie' ? 'Runtime' : 'Episode length',
    detail.runtimeMinutes ? runtime(detail.runtimeMinutes) : null,
  )
  add('Broadcast', detail.broadcast)
  add('Rated', card.audience ?? detail.certification)
  add('Collection', detail.collection)
  add('Countries', detail.countries.map(countryName))
  add('Languages', detail.languages)
  add('Budget', detail.budget ? money.format(detail.budget) : null)
  add('Box office', detail.revenue ? money.format(detail.revenue) : null)
  add('Platforms', card.platforms)
  add('Modes', detail.gameModes)
  add('Perspective', detail.perspectives)
  add('Rank', detail.rank ? `#${number.format(detail.rank)}` : null)
  add('Popularity', detail.popularityRank ? `#${number.format(detail.popularityRank)}` : null)
  add('Members', detail.members)
  add('Favourites', detail.favorites)
  add('Also known as', detail.alsoKnownAs)
  return facts
}

/** Names and values in two columns, or `dense` for a narrow place. */
export function Facts(props: { facts: readonly Fact[]; dense?: boolean; class?: string }) {
  return (
    <dl class={['divide-y text-sm', props.class]}>
      <For each={props.facts}>
        {(fact) => (
          <div
            class={[
              'grid',
              props.dense
                ? 'grid-cols-[5.75rem_minmax(0,1fr)] gap-3 py-2 text-[0.8125rem]'
                : 'grid-cols-[8rem_1fr] gap-4 py-2.5',
            ]}
          >
            <dt class="text-muted">{fact.label}</dt>
            <dd class="[overflow-wrap:anywhere]">{fact.value}</dd>
          </div>
        )}
      </For>
    </dl>
  )
}

export function Tags(props: { tags: readonly string[]; class?: string }) {
  return (
    <Show when={props.tags.length > 0}>
      <p class={['text-sm text-muted', props.class]}>{props.tags.join(', ')}</p>
    </Show>
  )
}

export function Section(props: { id: string; title: string; class?: string; children: JSX.Element }) {
  return (
    <section
      id={props.id}
      class={['scroll-mt-10 border-t pt-7', props.class]}
      aria-labelledby={`${props.id}-title`}
    >
      <h2 id={`${props.id}-title`} class="display text-3xl">
        {props.title}
      </h2>
      <div class="mt-5">{props.children}</div>
    </section>
  )
}
