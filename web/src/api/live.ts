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
      refresh('covers')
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
      void reloadSettings()
      break
  }
}

/** How long a tab may be out of sight before it stops listening. */
const PATIENCE = 10_000

/**
 * Follows the server's events until the returned function is called. `seen`
 * is the number of the last event the page already knows about.
 *
 * Hidden tabs let go of their connection: over plain HTTP, a browser opens
 * only six to a server, and pages in further tabs would wait for ever.
 */
export function followEvents(seen: number) {
  let source: EventSource | undefined
  let leaving: ReturnType<typeof setTimeout> | undefined

  const connect = () => {
    source = new EventSource('/api/events')
    source.addEventListener('message', (message) => {
      const event = JSON.parse(message.data as string) as ServerEvent
      const number = Number(message.lastEventId)
      if (event.type !== 'connected') handle(event)
      else if (number !== seen) handle({ type: 'resync' })
      seen = number
    })
  }
  const disconnect = () => {
    source?.close()
    source = undefined
  }
  const follow = () => {
    clearTimeout(leaving)
    if (document.visibilityState === 'hidden') leaving = setTimeout(disconnect, PATIENCE)
    else if (!source) connect()
  }
  follow()
  document.addEventListener('visibilitychange', follow)
  return () => {
    document.removeEventListener('visibilitychange', follow)
    clearTimeout(leaving)
    disconnect()
  }
}
