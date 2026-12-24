import type { JourneyItem } from '~/api/types'
import { localDate } from '~/lib/dates'

/** Room for one cover, including the space beside it. */
export const SLOT = 138
/** Titles hang above and below the line. */
export const LANES = 2
const EMPTY_MONTH = 44
/** Months of a year without any title take even less room. */
const EMPTY_YEAR_MONTH = 18
/** Free space before the first and after the last month. */
export const MARGIN = 80

export type Month = { key: string; year: number; month: number; x: number; width: number; count: number }
export type Placed = { item: JourneyItem; date: string; x: number; lane: number; low: boolean }
export type Layout = { months: Month[]; items: Placed[]; width: number }

const keyOf = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`

/**
 * Lays titles out along a line. A month is as wide as its titles need, so
 * busy months can be read and quiet ones do not leave long gaps.
 */
export function layOut(items: readonly JourneyItem[], today: string): Layout {
  if (items.length === 0) return { months: [], items: [], width: 0 }
  const dated = items.map((item) => ({ item, date: localDate(item.occurredAt) }))
  const byMonth = Map.groupBy(dated, ({ date }) => date.slice(0, 7))
  const busyYears = new Set(dated.map(({ date }) => date.slice(0, 4)))
  const [firstYear, firstMonth] = dated[0]!.date.split('-').map(Number) as [number, number]
  const lastDate = dated.at(-1)!.date > today ? dated.at(-1)!.date : today

  const months: Month[] = []
  const placed: Placed[] = []
  /** Where the next cover fits, for each lane. */
  const free = Array.from({ length: LANES }, () => MARGIN + SLOT / 2)
  let x = MARGIN
  for (let year = firstYear, month = firstMonth; keyOf(year, month) <= lastDate.slice(0, 7);) {
    const key = keyOf(year, month)
    const titles = byMonth.get(key) ?? []
    const empty = busyYears.has(String(year)) ? EMPTY_MONTH : EMPTY_YEAR_MONTH
    const width = titles.length ? Math.max(SLOT, Math.ceil(titles.length / LANES) * SLOT) : empty
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
    titles.forEach(({ item, date }, index) => {
      const wanted = x + ((Number(date.slice(8)) - 0.5) / days) * width
      const lane = placed.length % LANES
      // As close to its date as its neighbours allow, within its own month.
      const latest = x + width - SLOT / 2 - Math.floor((titles.length - 1 - index) / LANES) * SLOT
      const position = Math.max(free[lane]!, Math.min(wanted, Math.max(latest, x + SLOT / 2)))
      free[lane] = position + SLOT
      placed.push({ item, date, x: position, lane, low: Math.floor(placed.length / LANES) % 2 === 1 })
    })
    months.push({ key, year, month, x, width, count: titles.length })
    x += width
    if (month === 12) {
      year += 1
      month = 1
    } else month += 1
  }
  const end = Math.max(x, ...free.map((position) => position - SLOT / 2))
  return { months, items: placed, width: end + MARGIN }
}

/** The month at a position, or the nearest one. */
export const monthAt = (months: readonly Month[], x: number) =>
  months.findLast((month) => month.x <= x) ?? months[0]

/** Where a calendar date lies on the line. */
export function positionOf(months: readonly Month[], date: string) {
  const month = months.find((entry) => entry.key === date.slice(0, 7))
  if (!month) return null
  const days = new Date(Date.UTC(month.year, month.month, 0)).getUTCDate()
  return month.x + ((Number(date.slice(8)) - 0.5) / days) * month.width
}
