import { createMemo, createSignal, Show } from 'solid-js'
import type { Media, RatingBadge as Badge, RatingSource } from '~/api/types'
import { cn } from '~/lib/cn'
import { settings } from '~/lib/session'

export const ratingSources: Record<RatingSource, { name: string; initials: string }> = {
  kronoir: { name: 'Kronoir', initials: 'K' },
  myanimelist: { name: 'MyAnimeList', initials: 'MAL' },
  tmdb: { name: 'TMDB', initials: 'TMDB' },
  imdb: { name: 'IMDb', initials: 'IMDb' },
  rottentomatoes: { name: 'Rotten Tomatoes', initials: 'RT' },
  metacritic: { name: 'Metacritic', initials: 'MC' },
  igdb: { name: 'IGDB', initials: 'IGDB' },
  steam: { name: 'Steam', initials: 'ST' },
}

/** Who describes and scores the titles of a shelf. */
export const providerOf: Record<Media, RatingSource> = {
  anime: 'myanimelist',
  tv: 'tmdb',
  movie: 'tmdb',
  game: 'igdb',
}

const plain: Badge = { kind: 'initials', framed: true }

export const badgeOf = (source: RatingSource): Badge => settings().ratings.badges[source] ?? plain

function isDark() {
  const { theme } = settings()
  return theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : theme !== 'paper'
}

/** The mark of a rating source: its initials, or artwork the owner chose. */
export function RatingBadge(props: { source: RatingSource; badge?: Badge; class?: string }) {
  const badge = createMemo(() => props.badge ?? badgeOf(props.source))
  const artwork = createMemo(() => {
    const chosen = badge()
    if (chosen.kind === 'image') return chosen.url
    if (chosen.kind !== 'simple-icon') return null
    const color = (isDark() && chosen.darkColor) || chosen.color
    return `https://cdn.simpleicons.org/${chosen.slug}${color ? `/${encodeURIComponent(color)}` : ''}?viewbox=auto`
  })
  const [failed, setFailed] = createSignal<string | null>(null)
  return (
    <span
      class={cn(
        'inline-flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-sm text-[0.625rem] font-semibold tracking-tight text-muted',
        badge().framed && 'border border-line-strong',
        props.class,
      )}
      title={ratingSources[props.source].name}
      aria-hidden="true"
    >
      <Show when={artwork() !== failed() ? artwork() : null} fallback={ratingSources[props.source].initials}>
        {(source) => (
          <img
            src={source()}
            alt=""
            class={['max-h-full max-w-full object-contain', { 'p-1.5': badge().framed }]}
            onError={() => setFailed(source())}
          />
        )}
      </Show>
    </span>
  )
}
