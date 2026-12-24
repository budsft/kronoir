import { createFileRoute, notFound } from '@tanstack/solid-router'
import { timelineQuery } from '~/api/queries'
import { TimelinePage } from '~/features/timeline/timeline-page'
import { parsePeriod } from '~/lib/periods'
import { prefetch } from '~/lib/prefetch'

/** Where to arrive: a day, and a title on it to point out. */
type Destination = { date?: string; title?: number }

export const Route = createFileRoute('/$media/timeline/$year/$period')({
  validateSearch: (search: Record<string, unknown>): Destination => ({
    ...(typeof search.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(search.date) && { date: search.date }),
    ...(Number.isSafeInteger(search.title) && { title: search.title as number }),
  }),
  beforeLoad: ({ params }) => {
    const period = parsePeriod(params.media, params.year, params.period)
    if (!period) throw notFound()
    return { period }
  },
  loader: ({ params, context }) => {
    prefetch(timelineQuery(params.media, context.period.year, context.period.period))
  },
  component: () => {
    const params = Route.useParams()
    const context = Route.useRouteContext()
    const search = Route.useSearch()
    return <TimelinePage media={params().media} period={context().period} {...search()} />
  },
})
