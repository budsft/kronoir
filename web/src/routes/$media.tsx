import { createFileRoute, notFound } from '@tanstack/solid-router'
import { ShelfLayout } from '~/components/shell/shelf-layout'
import { isMedia } from '~/lib/media'

export const Route = createFileRoute('/$media')({
  params: {
    parse: ({ media }) => {
      if (!isMedia(media)) throw notFound()
      return { media }
    },
    stringify: ({ media }) => ({ media }),
  },
  component: () => {
    const params = Route.useParams()
    return <ShelfLayout media={params().media} />
  },
})
