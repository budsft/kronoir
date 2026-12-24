import type { PlayDay } from '~/api/types'
import { addDays, dateValue, DAY } from '~/lib/dates'

/** One calendar year of play time, with a slot for every day. */
export function yearOf(days: readonly PlayDay[], year: number): PlayDay[] {
  const known = new Map(days.map((day) => [day.date, day]))
  const first = `${year}-01-01`
  const length = Math.round((dateValue(`${year + 1}-01-01`) - dateValue(first)) / DAY)
  return Array.from({ length }, (_, index) => {
    const date = addDays(first, index)
    return known.get(date) ?? { date, seconds: 0, sessions: 0 }
  })
}

/** The years with play time and the current one, latest first. */
export const yearsOf = (days: readonly PlayDay[], currentYear: number) =>
  [...new Set([currentYear, ...days.map((day) => Number(day.date.slice(0, 4)))])].sort((a, b) => b - a)

/** The top of the scale in hours: the next round step above the longest day. */
export function scaleOf(days: readonly PlayDay[]) {
  const longest = Math.max(0, ...days.map((day) => day.seconds)) / 3600
  return [1, 2, 4, 6, 8, 12, 16].find((hours) => longest <= hours) ?? 24
}

/** How dark a day is in the calendar, from 0 (not played) to 4. */
export const levelOf = (day: PlayDay, hours: number) =>
  day.seconds === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((day.seconds / 3600 / hours) * 4)))
