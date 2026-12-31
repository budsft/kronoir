import type { DateField, DateLabel, ProgressItem } from '~/api/types'
import { ago, ahead, daysBetween, formatDate, formatTime, localDate, until } from '~/lib/dates'

/** A date in words, in parts for a place that has no room for all of it. */
export type DateParts = {
  /** What the date is about. Not the chosen field if a title has no such date. */
  field: DateField
  /** What happens, e.g. "Finished". Empty where `when` says it all. */
  verb: string
  when: string
  /** The same date the other way: exact if `when` is relative, and the reverse. */
  also: string | null
  /** It is about today, and still news. */
  today: boolean
}

export function dateParts(item: ProgressItem, label: DateLabel, now: number): DateParts {
  const today = localDate(now)
  const { field, format } = label
  const words = (when: string, extra: Partial<DateParts> = {}): DateParts => ({
    field,
    verb: '',
    when,
    also: null,
    today: false,
    ...extra,
  })
  /** Something that happened on a calendar date, or will. */
  const event = (past: string, future: string, date: string | null, missing: DateParts) => {
    if (date === null) return missing
    const days = daysBetween(date, today)
    const relative = days >= 0 ? ago(days) : ahead(-days)
    const [when, also] = format === 'exact' ? [formatDate(date), relative] : [relative, formatDate(date)]
    return words(when, { verb: days >= 0 ? past : future, also })
  }
  const since = (verb: string, instant: number | null, missing: string) =>
    event(verb, verb, instant === null ? null : localDate(instant), words(missing))
  const released = () => ({
    ...event('Released', 'Releases', item.releasedOn, words('No release date')),
    field: 'released' as const,
    today: item.releasedOn === today,
  })

  switch (field) {
    case 'added':
      return since('Added', item.addedAt, 'Added')
    case 'started':
      return since('Started', item.startedAt, 'In progress')
    case 'released':
    case 'upcoming':
      return released()
    case 'ended':
      return event('Ended', 'Ends', item.endedOn, words('Ended'))
    case 'last-aired':
      if (item.airsToday) return words('today', { verb: 'Airs', today: true })
      return event('Last aired', 'Airs', item.endedOn, released())
    case 'last-played':
      return item.activity?.lastPlayedAt ? since('Played', item.activity.lastPlayedAt, '') : released()
    case 'completed':
      return since(item.status === 'dropped' ? 'Dropped' : 'Finished', item.completedAt, 'Completed')
    case 'airing': {
      const next = item.nextAiringAt
      if (next === null) {
        return item.airsToday ? words('today', { verb: 'Airs', today: true }) : words('On the air')
      }
      const date = localDate(next)
      const day = formatDate(date, 'short')
      if (!item.airsToday) {
        const airs = event('Airs', 'Airs', date, words(''))
        return format === 'exact' ? airs : { ...airs, also: `${day}, ${formatTime(next)}` }
      }
      return date === today
        ? words(`today at ${formatTime(next)}`, { verb: 'Airs', also: until(next, now), today: true })
        : words('today', { verb: 'Aired', also: `Next ${day}`, today: true })
    }
  }
}

/** A date in words, e.g. "Finished 3 days ago" or "Airs tomorrow". */
export function progressLabel(item: ProgressItem, label: DateLabel, now: number): string {
  const { verb, when } = dateParts(item, label, now)
  return verb ? `${verb} ${when}` : when
}

export function playtimeParts(seconds: number): { amount: string; unit: 'm' | 'h' } {
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return { amount: String(minutes), unit: 'm' }
  const hours = minutes / 60
  const shown = hours < 10 ? Math.floor(hours * 10) / 10 : Math.floor(hours)
  return { amount: shown.toLocaleString(), unit: 'h' }
}

/** Play time to a glance: "45 min", "3.5 h", "120 h". */
export function playtime(seconds: number) {
  const { amount, unit } = playtimeParts(seconds)
  return `${amount} ${unit === 'h' ? 'h' : 'min'}`
}

/** The same where there is little room: "45m", "3.5h", "120h". */
export function playtimeShort(seconds: number) {
  const { amount, unit } = playtimeParts(seconds)
  return `${amount}${unit}`
}

/** "45 minutes", "1 hour", "120 hours". */
export function playtimeInWords(seconds: number) {
  const { amount, unit } = playtimeParts(seconds)
  return `${amount} ${unit === 'h' ? 'hour' : 'minute'}${amount === '1' ? '' : 's'}`
}
