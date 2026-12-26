import { createUniqueId, For, Show } from 'solid-js'
import type { Genre } from '~/api/types'
import { bootstrap } from '~/lib/session'
import { Group, Rows } from './parts'

const genres: readonly Genre[] = [
  'Drama',
  'Comedy',
  'Crime',
  'Mystery',
  'Thriller',
  'Suspense',
  'Romance',
  'Fantasy',
  'Science Fiction',
  'Horror',
  'Adventure',
  'Animation',
  'Anime',
  'History',
  'War',
  'Western',
  'Soap',
  'Mini-Series',
  'Action',
  'Family',
  'Children',
  'Musical',
  'Sport',
  'Martial Arts',
  'Food',
  'Travel',
  'Home and Garden',
  'Indie',
]

/** What a programme is, and not what it is about. */
const kinds: readonly Genre[] = [
  'Documentary',
  'Reality',
  'News',
  'Talk Show',
  'Game Show',
  'Awards Show',
  'Podcast',
]

type Choice = { value: readonly Genre[]; onChange: (value: Genre[]) => void }

/** Which genres of TheTVDB make a show a series. */
export function SeriesGenres(props: Choice) {
  const available = () => bootstrap()?.providers?.tvdb === true
  return (
    <Group
      title="Series"
      description="What counts as one, by its genres at TheTVDB. The rest is under Other."
    >
      <Show when={!available()}>
        <p class="mb-5 text-sm text-muted">
          This needs a TVDB_API_KEY on the server. Until then only news, reality and talk shows are told
          apart.
        </p>
      </Show>
      <Rows>
        <Chips
          {...props}
          label="Genres"
          description="A series has at least one of these."
          options={genres}
          disabled={!available()}
        />
        <Chips
          {...props}
          label="Kinds of show"
          description="Never a series, even with a genre from above, unless you choose them."
          options={kinds}
          disabled={!available()}
        />
      </Rows>
    </Group>
  )
}

function Chips(
  props: Choice & { label: string; description: string; options: readonly Genre[]; disabled: boolean },
) {
  const name = createUniqueId()
  const chosen = (genre: Genre) => props.value.includes(genre)
  const toggle = (genre: Genre) =>
    props.onChange(chosen(genre) ? props.value.filter((known) => known !== genre) : [...props.value, genre])
  return (
    <div role="group" aria-labelledby={name}>
      <p id={name} class="text-sm font-medium">
        {props.label}
      </p>
      <p class="mt-0.5 text-[0.8125rem] text-muted">{props.description}</p>
      <div class="mt-3 flex flex-wrap gap-1.5">
        <For each={props.options}>
          {(genre) => (
            <label class="relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line-strong pl-2.5 pr-3.5 text-[0.8125rem] text-muted transition-colors hover:text-foreground has-checked:border-transparent has-checked:bg-wash-strong has-checked:text-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-highlight has-disabled:cursor-not-allowed has-disabled:opacity-45">
              <input
                type="checkbox"
                class="unseen-input"
                checked={chosen(genre)}
                // One has to stay, or nothing would be a series.
                disabled={props.disabled || (props.value.length === 1 && chosen(genre))}
                onChange={() => toggle(genre)}
              />
              <i
                class={[chosen(genre) ? 'icon-[lucide--check]' : 'icon-[lucide--plus]', 'size-3.5']}
                aria-hidden="true"
              />
              {genre}
            </label>
          )}
        </For>
      </div>
    </div>
  )
}
