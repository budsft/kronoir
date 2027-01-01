import { For } from 'solid-js'
import { Logo } from '~/components/logo'
import { bootstrap } from '~/lib/session'
import { Group } from './parts'

const sources = [
  {
    name: 'TMDB',
    href: 'https://www.themoviedb.org/',
    text: 'TV and movie data and artwork. This product uses the TMDB API but is not endorsed or certified by TMDB.',
  },
  { name: 'IGDB', href: 'https://www.igdb.com/', text: 'Game data and artwork, provided by IGDB.com.' },
  {
    name: 'MyAnimeList',
    href: 'https://myanimelist.net/',
    text: 'Anime data and artwork, read through Tenrai. Kronoir is not affiliated with either.',
  },
  {
    name: 'OMDb',
    href: 'https://www.omdbapi.com/',
    text: 'IMDb, Rotten Tomatoes and Metacritic scores, licensed under CC BY-NC 4.0.',
  },
  {
    name: 'TheTVDB',
    href: 'https://thetvdb.com/',
    text: 'Genres of shows and the days on which seasons start. Metadata provided by TheTVDB. Please consider adding missing information or subscribing.',
  },
  {
    name: 'SteamGridDB',
    href: 'https://www.steamgriddb.com/',
    text: 'Covers of games on Steam, made or collected by its community. Kronoir is not affiliated with it.',
  },
  {
    name: 'Steam',
    href: 'https://store.steampowered.com/',
    text: 'Review counts and achievement pictures. Kronoir is not affiliated with Valve.',
  },
]

export function About() {
  return (
    <>
      <Group title="Kronoir" description="A timeline for the stories you keep.">
        <div class="flex items-center gap-4">
          <Logo class="size-12" />
          <div>
            <p class="figures font-medium">Version {bootstrap()?.version}</p>
            <a
              href="https://github.com/budsft/kronoir"
              target="_blank"
              rel="noreferrer"
              class="text-sm text-muted underline decoration-line-strong underline-offset-4 hover:text-foreground"
            >
              Source code
            </a>
          </div>
        </div>
      </Group>
      <Group title="Sources" description="Where the titles, covers and scores come from.">
        <dl class="-my-3.5 divide-y">
          <For each={sources}>
            {(source) => (
              <div class="grid gap-x-6 gap-y-1 py-3.5 text-sm sm:grid-cols-[8rem_1fr]">
                <dt>
                  <a
                    href={source.href}
                    target="_blank"
                    rel="noreferrer"
                    class="font-medium underline decoration-line-strong underline-offset-4 hover:decoration-foreground"
                  >
                    {source.name}
                  </a>
                </dt>
                <dd class="text-muted">{source.text}</dd>
              </div>
            )}
          </For>
        </dl>
      </Group>
    </>
  )
}
