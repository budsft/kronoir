import type { SteamSummary } from '~/api/types'

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })

const reviews = (total: number) => `${compact.format(total)} ${total === 1 ? 'review' : 'reviews'}`

/** "Very Positive · 5K reviews", or just the count while Steam has no word for it. */
export const steamVerdict = ({ score, label, total }: SteamSummary) =>
  score ? `${label} · ${reviews(total)}` : reviews(total)

/** "97% positive · 5K", short enough for a card. */
export const steamShare = ({ score, percent, total }: SteamSummary) =>
  score && percent !== null ? `${percent}% positive · ${compact.format(total)}` : reviews(total)
