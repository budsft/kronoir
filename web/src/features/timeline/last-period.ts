import type { Media } from '~/api/types'
import { today } from '~/lib/dates'
import { parsePeriod, periodOf, periodSlug, type Period } from '~/lib/periods'

const key = (media: Media) => `kronoir.timeline.${media}`

/** The period last read on a shelf, for this browser tab. */
export function lastPeriod(media: Media): Period {
  const [year = '', slug = ''] = (sessionStorage.getItem(key(media)) ?? '').split('/')
  return parsePeriod(media, year, slug) ?? periodOf(media, today())
}

export function rememberPeriod(media: Media, { year, period }: Period) {
  sessionStorage.setItem(key(media), `${year}/${periodSlug(media, period)}`)
}
