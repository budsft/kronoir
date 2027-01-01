import { createSignal, For, Show } from 'solid-js'
import type { Trailer } from '~/api/types'
import { copy } from '~/lib/copy'

const address = (trailer: Trailer) =>
  `https://www.youtube.com/watch?v=${encodeURIComponent(trailer.youtubeId)}`

const link = 'underline decoration-line-strong underline-offset-4 hover:text-foreground'

/** Loads YouTube's player only when a trailer is started. */
export function Trailers(props: { trailers: readonly Trailer[] }) {
  const [playing, setPlaying] = createSignal<string | null>(null)
  return (
    <ul class="grid gap-x-6 gap-y-8 sm:grid-cols-2">
      <For each={props.trailers} keyed={(trailer) => trailer.youtubeId}>
        {(trailer) => (
          <li class="min-w-0 sm:first:col-span-2">
            <div class="relative aspect-video overflow-hidden rounded-lg bg-black">
              <Show
                when={playing() === trailer().youtubeId}
                fallback={
                  <button
                    type="button"
                    class="group absolute inset-0"
                    aria-label={`Play ${trailer().title}`}
                    onClick={() => setPlaying(trailer().youtubeId)}
                  >
                    <img
                      src={`https://i.ytimg.com/vi/${trailer().youtubeId}/hqdefault.jpg`}
                      alt=""
                      loading="lazy"
                      class="size-full object-cover opacity-80 transition-opacity group-hover:opacity-100"
                    />
                    <span class="absolute bottom-3 left-3 flex size-13 items-center justify-center rounded-full bg-background/90 text-foreground transition-colors group-hover:bg-primary group-hover:text-on-primary">
                      <i class="icon-[lucide--play] size-5" aria-hidden="true" />
                    </span>
                  </button>
                }
              >
                <iframe
                  class="size-full"
                  src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(trailer().youtubeId)}?autoplay=1`}
                  title={trailer().title}
                  allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                  allowfullscreen
                />
              </Show>
            </div>
            <p class="mt-2.5 flex items-baseline justify-between gap-4 text-sm">
              <span class="min-w-0 truncate">{trailer().title}</span>
              <span class="flex shrink-0 gap-4 text-muted">
                <a href={address(trailer())} target="_blank" rel="noreferrer" class={link}>
                  YouTube
                </a>
                <button
                  type="button"
                  class={link}
                  aria-label={`Copy the link to ${trailer().title}`}
                  onClick={() => void copy(address(trailer()))}
                >
                  Copy link
                </button>
              </span>
            </p>
          </li>
        )}
      </For>
    </ul>
  )
}
