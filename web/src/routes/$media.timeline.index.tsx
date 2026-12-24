import { createFileRoute, redirect } from '@tanstack/solid-router'
import { lastPeriod } from '~/features/timeline/last-period'
import { periodSlug } from '~/lib/periods'

/** Continues where the owner left off, or starts at the current period. */
export const Route = createFileRoute('/$media/timeline/')({
  beforeLoad: ({ params: { media } }) => {
    const { year, period } = lastPeriod(media)
    throw redirect({
      to: '/$media/timeline/$year/$period',
      params: { media, year: String(year), period: periodSlug(media, period) },
      replace: true,
    })
  },
})
