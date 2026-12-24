import { reloadSettings } from '~/lib/session'
import { queryClient } from './queries'
import type { Media, ServerEvent } from './types'

const refresh = (...queryKey: unknown[]) => void queryClient.invalidateQueries({ queryKey })

function refreshLists(media: Media) {
  refresh('progress', media)
  refresh('journey', media)
  refresh('timeline', media)
  refresh('timeline-year', media)
  refresh('overview')
}

function handle(event: ServerEvent) {
  switch (event.type) {
    case 'window':
      refresh('timeline', event.media, event.year, event.period)
      refresh('timeline-year', event.media, event.year)
      break
    case 'titles':
      for (const id of event.ids) refresh('title', event.media, id)
      refreshLists(event.media)
      break
    case 'library':
      refresh('title', event.media)
      refresh('search', event.media)
      refresh('search', 'known')
      refreshLists(event.media)
      break
    case 'activity':
      refresh('activity')
      refresh('title', 'game')
      refreshLists('game')
      break
    case 'settings':
      void reloadSettings()
      break
    case 'jobs':
      refresh('jobs')
      break
    case 'resync':
      void queryClient.invalidateQueries()
      break
  }
}

/** Follows the server's events until the returned function is called. */
export function followEvents() {
  let connected = false
  const source = new EventSource('/api/events')
  source.addEventListener('open', () => {
    // Anything may have changed while the connection was down.
    if (connected) handle({ type: 'resync' })
    connected = true
  })
  source.addEventListener('message', (message) => {
    handle(JSON.parse(message.data as string) as ServerEvent)
  })
  return () => source.close()
}
