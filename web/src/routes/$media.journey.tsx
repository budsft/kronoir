import { createFileRoute } from '@tanstack/solid-router'
import { journeyQuery } from '~/api/queries'
import { JourneyPage } from '~/features/journey/journey-page'
import { prefetch } from '~/lib/prefetch'

export const Route = createFileRoute('/$media/journey')({
  validateSearch: (search: Record<string, unknown>): { title?: number } =>
    Number.isSafeInteger(search.title) ? { title: search.title as number } : {},
  loader: ({ params }) => {
    prefetch(journeyQuery(params.media))
  },
  component: () => {
    const params = Route.useParams()
    const search = Route.useSearch()
    return <JourneyPage media={params().media} title={search().title} />
  },
})
