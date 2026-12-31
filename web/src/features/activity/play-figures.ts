import type { PlayDay } from '~/api/types'
import { addDays, ago, daysBetween, localDate } from '~/lib/dates'

/** How much is unlocked. The first is never nothing, and only the last makes it whole. */
export function percentOf(unlocked: number, total: number) {
  if (unlocked <= 0 || total <= 0) return 0
  return Math.max(1, Math.min(100, Math.floor((unlocked / total) * 100)))
}

/** Seconds played on each of the last days, today last. */
export function recentOf(days: readonly PlayDay[], today: string, length: number): number[] {
  const known = new Map(days.map((day) => [day.date, day.seconds]))
  return Array.from({ length }, (_, index) => known.get(addDays(today, index + 1 - length)) ?? 0)
}

/** When a game was last played, with the number apart from its words: "5" and "days ago". */
export function lastPlayedParts(at: number | null, now: number): { value: string; unit: string | null } {
  if (at === null) return { value: 'Never', unit: null }
  const words = ago(daysBetween(localDate(at), localDate(now)))
  const [, count, unit] = /^(\d+) (.+)$/.exec(words) ?? []
  if (count && unit) return { value: count, unit }
  return { value: words.charAt(0).toUpperCase() + words.slice(1), unit: null }
}

export type Tier = 'unique' | 'elite' | 'rare' | 'common'

/** Fewer players than this share have it, in percent. */
export const TIERS = { unique: 3, elite: 10, rare: 35 }

/** How rare an achievement is. It is nothing special when nobody knows how many players have it. */
export function tierOf(share: number | null): Tier {
  if (share === null) return 'common'
  if (share < TIERS.unique) return 'unique'
  if (share < TIERS.elite) return 'elite'
  return share < TIERS.rare ? 'rare' : 'common'
}

/** Shares that are easy to picture, for those that more than one in five have. */
const FRACTIONS = [
  [1, 5],
  [1, 4],
  [3, 10],
  [1, 3],
  [2, 5],
  [1, 2],
  [3, 5],
  [2, 3],
  [7, 10],
  [3, 4],
  [4, 5],
  [9, 10],
] as const

const number = new Intl.NumberFormat()

/** How many players have an achievement, as somebody would tell it: 2.5% are 1 in 40. */
export function shareInWords(share: number) {
  if (share < 0.1) return 'Hardly any'
  if (share > 95) return 'Nearly all'
  if (share < 20) return `1 in ${number.format(Math.round(100 / share))}`
  const off = ([some, all]: (typeof FRACTIONS)[number]) => Math.abs((some / all) * 100 - share)
  return FRACTIONS.reduce((best, one) => (off(one) < off(best) ? one : best)).join(' in ')
}
