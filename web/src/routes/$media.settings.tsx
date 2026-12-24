import { createFileRoute } from '@tanstack/solid-router'
import { ShelfSettings } from '~/features/settings/shelf-settings'

export const Route = createFileRoute('/$media/settings')({
  component: () => {
    const params = Route.useParams()
    return <ShelfSettings media={params().media} />
  },
})
