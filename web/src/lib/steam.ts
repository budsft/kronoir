import type { SteamSummary } from '~/api/types'

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
/** For a card, where room is scarce: 5.2K, 36K, 504K. */
const short = new Intl.NumberFormat(undefined, { notation: 'compact' })

const reviews = (total: number) => `${compact.format(total)} ${total === 1 ? 'review' : 'reviews'}`

/** "Very Positive · 5K reviews", or just the count while Steam has no word for it. */
export const steamVerdict = ({ score, label, total }: SteamSummary) =>
  score ? `${label} · ${reviews(total)}` : reviews(total)

/** The same in two parts for a card. Steam has no word for fewer than ten reviews. */
export const steamParts = ({ score, label, total }: SteamSummary) =>
  score ? { verdict: label, count: short.format(total) } : { verdict: null, count: reviews(total) }

/** The colour of a step from 1 (worst) to 9 (best), for `--steam`. */
export function steamColor(score: number) {
  if (score >= 8) return 'var(--steam-great)'
  if (score >= 6) return 'var(--steam-good)'
  if (score === 5) return 'var(--steam-mixed)'
  if (score >= 3) return 'var(--steam-poor)'
  return score >= 1 ? 'var(--steam-awful)' : 'var(--muted-foreground)'
}

/** "Overwhelmingly" one or the other, which shines. */
export const isOverwhelming = (score: number) => score === 9 || score === 1
