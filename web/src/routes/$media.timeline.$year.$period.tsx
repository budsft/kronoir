import { createFileRoute, notFound } from '@tanstack/solid-router'
import { queryClient, timelineQuery } from '~/api/queries'
import { rememberPeriod } from '~/features/timeline/last-period'
import { TimelinePage } from '~/features/timeline/timeline-page'
import { parsePeriod } from '~/lib/periods'

export const Route = createFileRoute('/$media/timeline/$year/$period')({
  validateSearch: (search: Record<string, unknown>): { date?: string } =>
    typeof search.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(search.date) ? { date: search.date } : {},
  beforeLoad: ({ params }) => {
    const period = parsePeriod(params.media, params.year, params.period)
    if (!period) throw notFound()
    return { period }
  },
  loader: ({ params, context }) => {
    void queryClient.prefetchQuery(timelineQuery(params.media, context.period.year, context.period.period))
  },
  onEnter: ({ params, context }) => rememberPeriod(params.media, context.period),
  onStay: ({ params, context }) => rememberPeriod(params.media, context.period),
  component: () => {
    const params = Route.useParams()
    const context = Route.useRouteContext()
    const search = Route.useSearch()
    return <TimelinePage media={params().media} period={context().period} date={search().date} />
  },
})
