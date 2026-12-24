import { createFileRoute, redirect } from '@tanstack/solid-router'
import { lastPlace } from '~/features/timeline/memory'
import { periodSlug } from '~/lib/periods'

/** Continues where the owner left off, or starts at today. */
export const Route = createFileRoute('/$media/timeline/')({
  beforeLoad: ({ params: { media } }) => {
    const { period, date } = lastPlace(media)
    throw redirect({
      to: '/$media/timeline/$year/$period',
      params: { media, year: String(period.year), period: periodSlug(media, period.period) },
      search: date ? { date } : {},
      replace: true,
    })
  },
})
