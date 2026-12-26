import { createMemo, For, Show } from 'solid-js'
import type { TitlePage } from '~/api/types'
import { providerOf, ratingSources } from '~/components/rating-badge'

type Link = { name: string; href: string }

/** Where else to read about a title, starting with the source of its facts. */
function linksOf({ card, imdbId, tvdbId }: TitlePage): Link[] {
  const links: Link[] = []
  if (card.sourceUrl) links.push({ name: ratingSources[providerOf[card.media]].name, href: card.sourceUrl })
  if (imdbId) links.push({ name: 'IMDb', href: `https://www.imdb.com/title/${imdbId}/` })
  if (tvdbId) links.push({ name: 'TheTVDB', href: `https://thetvdb.com/dereferrer/series/${tvdbId}` })
  if (card.steam)
    links.push({ name: 'Steam', href: `https://store.steampowered.com/app/${card.steam.appId}/` })
  return links
}

export function Links(props: { page: TitlePage; class?: string }) {
  const links = createMemo(() => linksOf(props.page))
  return (
    <Show when={links().length > 0}>
      <ul class={['flex flex-wrap gap-x-5 gap-y-2 text-sm', props.class]} aria-label="Elsewhere">
        <For each={links()} keyed={(link) => link.name}>
          {(link) => (
            <li>
              <a
                href={link().href}
                target="_blank"
                rel="noreferrer"
                class="inline-flex items-center gap-1 underline decoration-line-strong underline-offset-4 hover:decoration-foreground"
              >
                {link().name}
                <i class="icon-[lucide--arrow-up-right] size-3.5 text-muted" aria-hidden="true" />
              </a>
            </li>
          )}
        </For>
      </ul>
    </Show>
  )
}
