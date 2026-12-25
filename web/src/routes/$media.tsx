import { createFileRoute, notFound } from '@tanstack/solid-router'
import { isMedia } from '~/lib/media'

export const Route = createFileRoute('/$media')({
  params: {
    parse: ({ media }) => {
      if (!isMedia(media)) throw notFound()
      return { media }
    },
    stringify: ({ media }) => ({ media }),
  },
})
