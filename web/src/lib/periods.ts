import type { Media } from '~/api/types'
import { monthName, toDate } from './dates'
import { usesSeasons } from './media'

/** A season (anime) or a month (everything else) of one year. */
export type Period = { year: number; period: number }

export const seasons = ['winter', 'spring', 'summer', 'fall'] as const

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export const periodCount = (media: Media) => (usesSeasons(media) ? 4 : 12)

export const periodName = (media: Media, period: number) =>
  usesSeasons(media) ? capitalize(seasons[period - 1] ?? '') : monthName(period)

/** The last part of a timeline address: "fall" or "10". */
export const periodSlug = (media: Media, period: number) =>
  usesSeasons(media) ? (seasons[period - 1] ?? 'winter') : String(period)

export function parsePeriod(media: Media, year: string, slug: string): Period | null {
  const parsedYear = Number(year)
  const period = usesSeasons(media)
    ? seasons.indexOf(slug as (typeof seasons)[number]) + 1
    : Number(slug)
  const valid =
    Number.isInteger(parsedYear) &&
    parsedYear >= 1970 &&
    parsedYear <= 2100 &&
    Number.isInteger(period) &&
    period >= 1 &&
    period <= periodCount(media)
  return valid ? { year: parsedYear, period } : null
}

export function periodOf(media: Media, date: string): Period {
  const month = Number(date.slice(5, 7))
  return {
    year: Number(date.slice(0, 4)),
    period: usesSeasons(media) ? Math.ceil(month / 3) : month,
  }
}

export function shiftPeriod(media: Media, { year, period }: Period, by: number): Period {
  const count = periodCount(media)
  const index = year * count + (period - 1) + by
  return { year: Math.floor(index / count), period: (index % count) + 1 }
}

/** Every date of a period, first to last. */
export function datesOf(startsOn: string, endsOn: string) {
  const dates: string[] = []
  for (let day = Date.parse(startsOn); day < Date.parse(endsOn); day += 86_400_000) dates.push(toDate(day))
  return dates
}
