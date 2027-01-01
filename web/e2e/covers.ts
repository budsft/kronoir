import type { TitlePage } from '../src/api/types'
import { expect, type Kronoir } from './test'

const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

/** The first game in progress that is on Steam. */
export async function steamGame(kronoir: Kronoir) {
  for (const { id, title } of await kronoir.titles('game')) {
    const { card, coverChoices } = await kronoir.get<TitlePage>(`/titles/game/${id}`)
    if (coverChoices && card.steam) return { id, title, appId: card.steam.appId }
  }
  return expect(null, 'the demo has a game on Steam').not.toBeNull() as never
}

/** Two covers of a game at SteamGridDB, best first. */
export function offerCovers({ providers }: Kronoir, appId: number) {
  const grid = (id: number, name: string) => ({
    id,
    url: `https://cdn2.steamgriddb.com/grid/${id}.png`,
    thumb: `https://cdn2.steamgriddb.com/thumb/${id}.jpg`,
    author: { name },
  })
  providers.answer(`/steamgriddb/grids/steam/${appId}?`, {
    body: { data: [grid(11, 'Vera'), grid(12, 'Otto')] },
  })
  providers.answer('/steamgriddb-cdn/', { body: pixel })
}
