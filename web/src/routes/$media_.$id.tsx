import { createFileRoute, notFound } from '@tanstack/solid-router'
import { titleQuery } from '~/api/queries'
import { TitlePage } from '~/features/title/title-page'
import { isMedia } from '~/lib/media'
import { prefetch } from '~/lib/prefetch'

export const Route = createFileRoute('/$media_/$id')({
  params: {
    parse: ({ media, id }) => {
      if (!isMedia(media) || !/^[1-9]\d{0,14}$/.test(id)) throw notFound()
      return { media, id }
    },
    stringify: (params) => params,
  },
  loader: ({ params }) => {
    prefetch(titleQuery(params.media, Number(params.id)))
  },
  component: () => {
    const params = Route.useParams()
    return <TitlePage media={params().media} id={Number(params().id)} />
  },
})
