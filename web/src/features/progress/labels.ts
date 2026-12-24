import type { DateLabel, ProgressItem } from '~/api/types'
import { ago, ahead, daysBetween, formatDate, formatTime, localDate } from '~/lib/dates'

/** A date in words, e.g. "Finished 3 days ago" or "Airs tomorrow". */
export function progressLabel(item: ProgressItem, label: DateLabel, now: number): string {
  const today = localDate(now)
  const exact = label.format === 'exact'
  /** Something that happened on a calendar date, or will. */
  const event = (past: string, future: string, date: string | null, missing: string) => {
    if (date === null) return missing
    const days = daysBetween(date, today)
    if (exact) return `${days >= 0 ? past : future} ${formatDate(date)}`
    return days >= 0 ? `${past} ${ago(days)}` : `${future} ${ahead(-days)}`
  }
  const since = (verb: string, instant: number | null, missing: string) =>
    event(verb, verb, instant === null ? null : localDate(instant), missing)
  const released = () => event('Released', 'Releases', item.releasedOn, 'No release date yet')

  switch (label.field) {
    case 'added':
      return since('Added', item.addedAt, 'Added')
    case 'started':
      return since('Started', item.startedAt, 'In progress')
    case 'released':
    case 'upcoming':
      return released()
    case 'ended':
      return event('Ended', 'Ends', item.endedOn, 'Ended')
    case 'last-aired':
      return event('Last aired', 'Airs', item.endedOn, released())
    case 'last-played':
      return item.activity?.lastPlayedAt ? since('Played', item.activity.lastPlayedAt, '') : released()
    case 'completed':
      return since(item.status === 'dropped' ? 'Dropped' : 'Finished', item.completedAt, 'Completed')
    case 'airing': {
      const next = item.nextAiringAt
      if (item.airsToday) {
        const later = next !== null && localDate(next) === today
        return later ? `Airs today at ${formatTime(next)}` : next === null ? 'Airs today' : 'Aired today'
      }
      if (next === null) return 'On the air'
      return event('Airs', 'Airs', localDate(next), '')
    }
  }
}

/** Play time to a glance: "45 min", "3.5 h", "120 h". */
export function playtime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = minutes / 60
  return hours < 10
    ? `${(Math.floor(hours * 10) / 10).toLocaleString()} h`
    : `${Math.floor(hours).toLocaleString()} h`
}
