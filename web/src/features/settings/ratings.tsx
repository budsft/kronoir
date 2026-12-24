import { createSignal, For, Show } from 'solid-js'
import type { RatingBadge as Badge, RatingSource } from '~/api/types'
import { badgeOf, RatingBadge, ratingSources } from '~/components/rating-badge'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/field'
import { Select } from '~/components/ui/select'
import { SwitchRow } from '~/components/ui/switch'
import { changeSettings, settings } from '~/lib/session'
import { Group } from './parts'

const kinds = [
  { value: 'initials', label: 'Initials' },
  { value: 'image', label: 'Image address' },
  { value: 'simple-icon', label: 'Simple Icons' },
] as const

export function RatingsSettings() {
  return (
    <>
      <Group
        title="Third-party marks"
        description="Logos belong to their owners. Kronoir shows initials until you choose otherwise."
      >
        <SwitchRow
          label="I may use the marks I choose"
          description="You take responsibility for the artwork. It loads from the address you give, or from simpleicons.org."
          class="py-0"
          checked={settings().ratings.artworkAcknowledged}
          onChange={(artworkAcknowledged) => {
            // Without the note only initials are allowed.
            const badges = artworkAcknowledged
              ? undefined
              : Object.fromEntries(Object.keys(settings().ratings.badges).map((source) => [source, null]))
            void changeSettings({ ratings: { artworkAcknowledged, ...(badges && { badges }) } })
          }}
        />
      </Group>
      <Group title="Badges" description="They stand beside the scores on title pages.">
        <ul class="-my-3.5 divide-y">
          <For each={Object.keys(ratingSources) as RatingSource[]}>
            {(source) => <SourceRow source={source} />}
          </For>
        </ul>
      </Group>
    </>
  )
}

function SourceRow(props: { source: RatingSource }) {
  const saved = () => badgeOf(props.source)
  const [draft, setDraft] = createSignal<Badge>(() => saved())
  const name = () => ratingSources[props.source].name
  const save = (badge: Badge) => {
    // Fields of another kind of badge have to go, not just the ones it shares.
    const stale = Object.keys(settings().ratings.badges[props.source] ?? {}).filter((key) => !(key in badge))
    const change = { ...Object.fromEntries(stale.map((key) => [key, null])), ...badge }
    setDraft(badge)
    return changeSettings({ ratings: { badges: { [props.source]: change } } })
  }
  const changed = () => JSON.stringify(draft()) !== JSON.stringify(saved())
  const choose = (kind: Badge['kind']) => {
    const { framed } = draft()
    if (kind === 'initials') void save({ kind, framed })
    else if (kind === 'image') setDraft({ kind, url: '', framed })
    else setDraft({ kind, slug: '', color: '', darkColor: '', framed })
  }
  const edit = (change: Partial<Record<'url' | 'slug' | 'color' | 'darkColor', string>>) =>
    setDraft((current) => ({ ...current, ...change }) as Badge)
  return (
    <li class="grid grid-cols-[2.25rem_1fr] gap-x-4 gap-y-3 py-3.5 sm:grid-cols-[2.25rem_9rem_1fr] sm:gap-x-6">
      <RatingBadge source={props.source} badge={draft()} />
      <p class="self-center text-sm font-medium">{name()}</p>
      <div class="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-1">
        <Select
          label={`Badge for ${name()}`}
          class="w-40"
          value={draft().kind}
          options={settings().ratings.artworkAcknowledged ? kinds : kinds.slice(0, 1)}
          onChange={choose}
        />
        <Button
          variant={draft().framed ? 'outline' : 'ghost'}
          size="sm"
          class="h-9"
          aria-pressed={draft().framed ? 'true' : 'false'}
          onClick={() => {
            const next = { ...draft(), framed: !draft().framed }
            if (next.kind === 'initials' || !changed()) void save(next)
            else setDraft(next)
          }}
        >
          {draft().framed ? 'Framed' : 'No frame'}
        </Button>
        <Show when={draft().kind !== 'initials' ? draft() : null}>
          {(badge) => (
            <form
              class="flex w-full flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                void save(badge())
              }}
            >
              <Show
                when={
                  badge().kind === 'simple-icon' ? (badge() as Extract<Badge, { kind: 'simple-icon' }>) : null
                }
                fallback={
                  <Input
                    aria-label={`Image address for ${name()}`}
                    placeholder="https://"
                    type="url"
                    required
                    class="h-9 min-w-56 flex-1 text-sm"
                    value={(badge() as Extract<Badge, { kind: 'image' }>).url}
                    onInput={(event) => edit({ url: event.currentTarget.value })}
                  />
                }
              >
                {(icon) => (
                  <>
                    <Input
                      aria-label={`Simple Icons name for ${name()}`}
                      placeholder="Name, such as imdb"
                      required
                      class="h-9 w-44 text-sm"
                      value={icon().slug}
                      onInput={(event) => edit({ slug: event.currentTarget.value })}
                    />
                    <Input
                      aria-label={`Colour for ${name()}`}
                      placeholder="Colour"
                      class="h-9 w-28 text-sm"
                      value={icon().color}
                      onInput={(event) => edit({ color: event.currentTarget.value })}
                    />
                    <Input
                      aria-label={`Colour for ${name()} on dark themes`}
                      placeholder="On dark"
                      class="h-9 w-28 text-sm"
                      value={icon().darkColor}
                      onInput={(event) => edit({ darkColor: event.currentTarget.value })}
                    />
                  </>
                )}
              </Show>
              <Show when={changed()}>
                <Button type="submit" size="sm" class="h-9">
                  Save
                </Button>
                <Button variant="ghost" size="sm" class="h-9" onClick={() => setDraft(saved())}>
                  Cancel
                </Button>
              </Show>
            </form>
          )}
        </Show>
      </div>
    </li>
  )
}
