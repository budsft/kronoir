import { createFileRoute } from '@tanstack/solid-router'
import { progressQuery, queryClient } from '~/api/queries'
import type { Tab } from '~/api/types'
import { isTab, ProgressPage } from '~/features/progress/progress-page'

export const Route = createFileRoute('/$media/progress')({
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } =>
    isTab(search.tab) && search.tab !== 'current' ? { tab: search.tab } : {},
  loaderDeps: ({ search }) => ({ tab: search.tab ?? 'current' }),
  loader: ({ params, deps }) => {
    void queryClient.prefetchQuery(progressQuery(params.media, deps.tab))
  },
  component: () => {
    const params = Route.useParams()
    const search = Route.useSearch()
    return <ProgressPage media={params().media} tab={search().tab ?? 'current'} />
  },
})
