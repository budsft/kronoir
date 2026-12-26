/**
 * Calendar dates are ISO strings such as "2026-10-03" and have no time zone.
 * Instants are Unix milliseconds and are shown in the viewer's zone.
 */

export const DAY = 86_400_000

const locale = navigator.language.startsWith('en') ? navigator.language : 'en-GB'

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options)

const formats = {
  full: format({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
  short: format({ day: 'numeric', month: 'short', timeZone: 'UTC' }),
  long: format({ weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }),
  weekday: format({ weekday: 'long', timeZone: 'UTC' }),
  month: format({ month: 'long', timeZone: 'UTC' }),
  monthShort: format({ month: 'short', timeZone: 'UTC' }),
}

/** The UTC instant at the start of a calendar date. */
export const dateValue = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`)

export const toDate = (value: number) => new Date(value).toISOString().slice(0, 10)

/** The viewer's calendar date at an instant. */
export function localDate(instant: number) {
  const date = new Date(instant)
  return toDate(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
}

export const addDays = (date: string, days: number) => toDate(dateValue(date) + days * DAY)

/** Whole days from one calendar date to another. */
export const daysBetween = (from: string, to: string) => Math.round((dateValue(to) - dateValue(from)) / DAY)

export const formatDate = (date: string, style: keyof typeof formats = 'full') =>
  formats[style].format(dateValue(date))

/** An instant as a date in the viewer's zone. */
export const formatInstant = (instant: number, style: keyof typeof formats = 'full') =>
  formatDate(localDate(instant), style)

export const formatTime = (instant: number) => format({ hour: 'numeric', minute: '2-digit' }).format(instant)

export const monthName = (month: number) => formats.month.format(Date.UTC(2026, month - 1, 1))
export const monthShort = (month: number) => formats.monthShort.format(Date.UTC(2026, month - 1, 1))

const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`

/** "today", "yesterday", "5 days ago", "3 months ago". */
export function ago(days: number) {
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days <= 45) return `${plural(days, 'day')} ago`
  if (days < 365) return `${plural(Math.floor(days / 30), 'month')} ago`
  return `${plural(Math.floor(days / 365), 'year')} ago`
}

/** "today", "tomorrow", "in 5 days". */
export function ahead(days: number) {
  if (days <= 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days <= 60) return `in ${plural(days, 'day')}`
  return `in ${plural(Math.round(days / 30), 'month')}`
}

/** How long until an instant on the same day: "in 3 h 10 min", "in 25 min", "now". */
export function until(instant: number, now: number) {
  const minutes = Math.ceil((instant - now) / 60_000)
  if (minutes <= 0) return 'now'
  const hours = Math.floor(minutes / 60)
  const parts = [hours > 0 && `${hours} h`, minutes % 60 > 0 && `${minutes % 60} min`]
  return `in ${parts.filter(Boolean).join(' ')}`
}

/** How long ago an instant was: "just now", "5 minutes ago", "yesterday". */
export function since(instant: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - instant) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`
  const hours = Math.floor(minutes / 60)
  return hours < 12 ? `${plural(hours, 'hour')} ago` : ago(daysBetween(localDate(instant), localDate(now)))
}
