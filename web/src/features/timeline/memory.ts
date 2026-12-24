import type { Media } from '~/api/types'
import { today } from '~/lib/clock'
import { parsePeriod, periodOf, periodSlug, type Period } from '~/lib/periods'
import type { CategoryFilter } from './model'

const placeKey = (media: Media) => `kronoir.timeline.${media}`
const categoryKey = (media: Media) => `kronoir.timeline.${media}.category`

export type Place = { period: Period; date: string }

/** Where this browser tab last was on a shelf's timeline, or today. */
export function lastPlace(media: Media): Place {
  const [year = '', slug = '', date = ''] = (sessionStorage.getItem(placeKey(media)) ?? '').split('/')
  const period = parsePeriod(media, year, slug)
  return period ? { period, date } : { period: periodOf(media, today()), date: today() }
}

export function rememberPlace(media: Media, { year, period }: Period, date = '') {
  sessionStorage.setItem(placeKey(media), `${year}/${periodSlug(media, period)}/${date}`)
}

/** The category chosen last, which outlives the tab. */
export const lastCategory = (media: Media) =>
  (localStorage.getItem(categoryKey(media)) ?? 'all') as CategoryFilter

export const rememberCategory = (media: Media, category: CategoryFilter) =>
  localStorage.setItem(categoryKey(media), category)
