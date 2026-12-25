import type { Category, Media, Status } from '~/api/types'

export const allMedia: readonly Media[] = ['anime', 'tv', 'movie', 'game']

export const isMedia = (value: string): value is Media => allMedia.includes(value as Media)

export const mediaLabel: Record<Media, string> = {
  anime: 'Anime',
  tv: 'TV',
  movie: 'Movies',
  game: 'Games',
}

export const mediaIcon: Record<Media, string> = {
  anime: 'icon-[lucide--sparkle]',
  tv: 'icon-[lucide--tv]',
  movie: 'icon-[lucide--clapperboard]',
  game: 'icon-[lucide--gamepad-2]',
}

export const usesSeasons = (media: Media) => media === 'anime'

export const categoryLabel: Record<Category, string> = {
  series: 'Series',
  'anime-movie': 'Movies',
  'tv-series': 'Series',
  'tv-documentary': 'Documentaries',
  'tv-other': 'Other',
  movie: 'Movies',
  steam: 'Steam',
  nintendo: 'Nintendo',
  playstation: 'PlayStation',
}

export const categoriesOf: Record<Media, readonly Category[]> = {
  anime: ['series', 'anime-movie'],
  tv: ['tv-series', 'tv-documentary', 'tv-other'],
  movie: ['movie'],
  game: ['steam', 'nintendo', 'playstation'],
}

const inProgress = (media: Media) => (media === 'game' ? 'Playing' : 'Watching')

export const statusLabel = (status: Status, media: Media) =>
  ({
    planned: 'Not started',
    watching: inProgress(media),
    stashed: 'Stashed',
    finished: 'Finished',
    skipped: 'Skipped',
    dropped: 'Dropped',
  })[status]

export const statusIcon: Record<Status, string> = {
  planned: 'icon-[lucide--circle-dashed]',
  watching: 'icon-[lucide--play]',
  stashed: 'icon-[lucide--package]',
  finished: 'icon-[lucide--check]',
  skipped: 'icon-[lucide--fast-forward]',
  dropped: 'icon-[lucide--x]',
}

/** The colour of a status, for `--status`. */
export const statusColor = (status: Status) =>
  status === 'planned' ? 'var(--faint-foreground)' : `var(--${status})`

/** Nothing left to decide about the title. */
export const isSettled = (status: Status) =>
  status === 'finished' || status === 'skipped' || status === 'dropped'
