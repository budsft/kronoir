import type { DateField, Direction, Media, PerGroup, PerList } from '~/api/types'

export const fieldLabel: Record<DateField, string> = {
  added: 'Date added',
  started: 'Date started',
  released: 'Release date',
  airing: 'Next episode',
  ended: 'End date',
  'last-aired': 'Latest episode',
  upcoming: 'Release date',
  completed: 'Date completed',
  'last-played': 'Last played',
}

type List = keyof PerList<unknown>
type Group = keyof PerGroup<unknown>

const extra: Record<Media, { sort: DateField[]; label: DateField[] }> = {
  anime: { sort: ['ended'], label: ['started'] },
  tv: { sort: ['last-aired'], label: ['last-aired'] },
  movie: { sort: [], label: [] },
  game: { sort: ['last-played'], label: ['started', 'last-played'] },
}

/** What a list can be sorted by. The server accepts the same fields. */
export function sortFields(media: Media, list: List): DateField[] {
  switch (list) {
    case 'airing':
      return ['airing', 'added']
    case 'upcoming':
      return ['upcoming', 'added']
    case 'completed':
      return ['completed', 'added']
    default:
      return ['added', 'released', ...extra[media].sort]
  }
}

/** Which dates a card can show. The server accepts the same fields. */
export function labelFields(media: Media, group: Group): DateField[] {
  switch (group) {
    case 'airing':
    case 'ended':
    case 'upcoming':
    case 'completed':
      return [group, 'added', 'released']
    default:
      return ['added', 'released', ...extra[media].label]
  }
}

/** The two directions in words that fit the date. */
export function directions(field: DateField): { value: Direction; label: string }[] {
  const ahead = field === 'airing' || field === 'upcoming'
  return ahead
    ? [
        { value: 'asc', label: 'Soonest first' },
        { value: 'desc', label: 'Latest first' },
      ]
    : [
        { value: 'desc', label: 'Newest first' },
        { value: 'asc', label: 'Oldest first' },
      ]
}

/** Only anime tells what is on the air apart from what has ended. */
export const listsOf = (media: Media): List[] =>
  media === 'anime'
    ? ['airing', 'current', 'stash', 'upcoming', 'completed']
    : ['current', 'stash', 'upcoming', 'completed']

export const groupsOf = (media: Media): Group[] =>
  media === 'anime'
    ? ['airing', 'current', 'ended', 'stash', 'upcoming', 'completed']
    : ['current', 'stash', 'upcoming', 'completed']

export const groupLabel = (group: Group, media: Media) =>
  ({
    airing: 'On the air',
    current: media === 'game' ? 'Playing' : media === 'anime' ? 'Also watching' : 'Watching',
    ended: 'Ended',
    stash: 'Stash',
    upcoming: 'Upcoming',
    completed: 'Completed',
  })[group]
