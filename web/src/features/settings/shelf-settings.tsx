import { createSignal, For, Loading, Show } from 'solid-js'
import type {
  Category,
  DateField,
  Media,
  PerGroup,
  PerList,
  ShelfSettings as Shelf,
  TimelineSettings,
} from '~/api/types'
import { Page } from '~/components/shell/page'
import { TopRow } from '~/components/shell/top-row'
import { Input } from '~/components/ui/field'
import { Select } from '~/components/ui/select'
import { SwitchRow } from '~/components/ui/switch'
import { categoriesOf, categoryLabel, mediaLabel } from '~/lib/media'
import type { Patch } from '~/lib/merge-patch'
import { layoutOptions } from '~/features/progress/looks'
import { changeSettings, settings } from '~/lib/session'
import { directions, fieldLabel, groupLabel, groupsOf, labelFields, listsOf, sortFields } from './date-fields'
import { LocalePicker } from './locale-picker'
import { BoxFields, GlassFields, layoutChoices, sizeChoices } from './looks'
import { Choice, fieldWidth, Group, Row, Rows } from './parts'
import { BoxPreview, GlassPreview } from './previews'
import { SeriesGenres } from './series-genres'
import { sizeOptions, sizePlaces, tabNames, tabs } from './views'

export function ShelfSettings(props: { media: Media }) {
  const shelf = () => settings().shelves[props.media]
  const change = (patch: Patch<Shelf>) => void changeSettings({ shelves: { [props.media]: patch } })
  return (
    <Page>
      <TopRow>
        <h1 class="display whitespace-nowrap text-[clamp(1.625rem,6vw,2.5rem)]">
          {mediaLabel[props.media]} settings
        </h1>
      </TopRow>
      <div class="max-w-[76rem] pt-4 sm:pt-6">
        <Show when={props.media !== 'movie'}>
          <Categories
            media={props.media}
            value={shelf().categories}
            showAll={shelf().showAll}
            onChange={change}
          />
        </Show>
        <Show when={props.media === 'tv'}>
          <SeriesGenres
            value={settings().timeline.seriesGenres}
            onChange={(seriesGenres) => void changeSettings({ timeline: { seriesGenres } })}
          />
        </Show>
        <Show when={props.media === 'anime'}>
          <AnimeContent />
        </Show>
        <Show when={props.media === 'tv' || props.media === 'movie'}>
          <Group title="Origin" description="Narrows the timeline. Titles you already follow stay.">
            <Rows>
              <Row label="Countries">
                <LocalePicker
                  kind="countries"
                  value={shelf().countries}
                  onChange={(countries) => change({ countries })}
                />
              </Row>
              <Row label="Original languages">
                <LocalePicker
                  kind="languages"
                  value={shelf().languages}
                  onChange={(languages) => change({ languages })}
                />
              </Row>
            </Rows>
          </Group>
        </Show>
        <Lists media={props.media} shelf={shelf()} onChange={change} />
        <Dates
          media={props.media}
          title="Dates on cards"
          description="What Compact, Posters and Glass3D show."
          value={shelf().progress.cardDates}
          onChange={(cardDates) => change({ progress: { cardDates } })}
        />
        <Dates
          media={props.media}
          title="Dates on boxes"
          description="What is printed on TheBox labels."
          value={shelf().progress.boxDates}
          onChange={(boxDates) => change({ progress: { boxDates } })}
        />
        <Looks media={props.media} shelf={shelf()} onChange={change} />
        <Group title="In the menu">
          <SwitchRow
            label={`Show ${mediaLabel[props.media]} in the menu`}
            description="Switching it off changes nothing about your titles, and following one brings it back."
            class="py-0"
            checked={shelf().enabled}
            onChange={(enabled) => change({ enabled })}
          />
        </Group>
      </div>
    </Page>
  )
}

type Change = (patch: Patch<Shelf>) => void

function Categories(props: { media: Media; value: readonly Category[]; showAll: boolean; onChange: Change }) {
  const toggle = (category: Category, on: boolean) =>
    props.onChange({
      categories: on ? [...props.value, category] : props.value.filter((known) => known !== category),
    })
  return (
    <Group
      title="Categories"
      description="What you leave out neither shows nor counts towards a complete timeline."
    >
      <Rows>
        <For each={categoriesOf[props.media]}>
          {(category) => (
            <SwitchRow
              label={categoryLabel[category]}
              description={
                category === 'tv-other'
                  ? 'Reality, talk shows, sport and anything else that is no series.'
                  : undefined
              }
              checked={props.value.includes(category)}
              // One has to stay, or the shelf would be empty.
              disabled={props.value.length === 1 && props.value.includes(category)}
              onChange={(on) => toggle(category, on)}
            />
          )}
        </For>
        <SwitchRow
          label="All"
          description="A choice on the timeline that shows them together."
          checked={props.showAll}
          disabled={props.value.length === 1}
          onChange={(showAll) => props.onChange({ showAll })}
        />
      </Rows>
    </Group>
  )
}

const animeContent: { key: keyof TimelineSettings; label: string; description: string }[] = [
  { key: 'showKids', label: 'For children', description: 'Titles made for a young audience.' },
  { key: 'showAdult', label: 'Adults only', description: 'Titles rated Rx.' },
  { key: 'showKorean', label: 'Korean', description: 'Titles recognised as Korean productions.' },
  { key: 'showChinese', label: 'Chinese', description: 'Titles recognised as Chinese productions.' },
]

function AnimeContent() {
  return (
    <Group title="Also show" description="Left out of the timeline unless you switch them on.">
      <Rows>
        <For each={animeContent}>
          {(option) => (
            <SwitchRow
              label={option.label}
              description={option.description}
              checked={settings().timeline[option.key] === true}
              onChange={(on) => void changeSettings({ timeline: { [option.key]: on } })}
            />
          )}
        </For>
      </Rows>
    </Group>
  )
}

function Lists(props: { media: Media; shelf: Shelf; onChange: Change }) {
  const order = (list: keyof PerList<unknown>) => props.shelf.progress.order[list]
  return (
    <Group
      title="Lists"
      description="How Progress sorts each list and how many titles it shows. Titles without the date come last."
    >
      <Rows>
        <For each={listsOf(props.media)}>
          {(list) => (
            <Row label={groupLabel(list, props.media)}>
              <Select
                label={`Sort ${groupLabel(list, props.media)} by`}
                class={fieldWidth}
                value={order(list).field}
                options={sortFields(props.media, list).map((field) => ({
                  value: field,
                  label: fieldLabel[field],
                }))}
                onChange={(field) => props.onChange({ progress: { order: { [list]: { field } } } })}
              />
              <Select
                label={`Direction of ${groupLabel(list, props.media)}`}
                class={fieldWidth}
                value={order(list).direction}
                options={directions(order(list).field)}
                onChange={(direction) => props.onChange({ progress: { order: { [list]: { direction } } } })}
              />
              <Limit
                label={`Most titles in ${groupLabel(list, props.media)}`}
                value={props.shelf.progress.limits[list]}
                onChange={(limit) => props.onChange({ progress: { limits: { [list]: limit } } })}
              />
            </Row>
          )}
        </For>
      </Rows>
    </Group>
  )
}

function Limit(props: { label: string; value: number; onChange: (value: number) => void }) {
  const [draft, setDraft] = createSignal(() => String(props.value))
  const commit = () => {
    const value = Math.round(Number(draft()))
    if (value >= 1 && value <= 100) {
      if (value !== props.value) props.onChange(value)
    } else setDraft(String(props.value))
  }
  return (
    <label class="flex items-center gap-2 text-sm text-muted">
      <span class="max-sm:sr-only">up to</span>
      <Input
        aria-label={props.label}
        inputmode="numeric"
        maxlength={3}
        class="figures h-9 w-13 px-1 text-center text-sm sm:w-14"
        value={draft()}
        onInput={(event) => setDraft(event.currentTarget.value)}
        onChange={commit}
        onKeyDown={(event) => event.key === 'Enter' && commit()}
      />
    </label>
  )
}

function Dates(props: {
  media: Media
  title: string
  description: string
  value: Shelf['progress']['cardDates']
  onChange: (change: Patch<Shelf['progress']['cardDates']>) => void
}) {
  const name = (group: keyof PerGroup<unknown>) => `${props.title}, ${groupLabel(group, props.media)}`
  return (
    <Group title={props.title} description={props.description}>
      <Rows>
        <For each={groupsOf(props.media)}>
          {(group) => (
            <Row label={groupLabel(group, props.media)}>
              <Select
                label={name(group)}
                class={fieldWidth}
                value={props.value[group].field}
                options={labelFields(props.media, group).map((field: DateField) => ({
                  value: field,
                  label: fieldLabel[field],
                }))}
                onChange={(field) => props.onChange({ [group]: { field } })}
              />
              <Select
                label={`${name(group)}, form`}
                class={fieldWidth}
                value={props.value[group].format}
                options={[
                  { value: 'relative', label: '3 days ago' },
                  { value: 'exact', label: 'Exact date' },
                ]}
                onChange={(format) => props.onChange({ [group]: { format } })}
              />
            </Row>
          )}
        </For>
      </Rows>
    </Group>
  )
}

/** Views, Glass3D and TheBox for this shelf, or the defaults for all. */
function Looks(props: { media: Media; shelf: Shelf; onChange: Change }) {
  const defaults = () => settings().layout
  const defaultName = (view: string) => layoutOptions.find((option) => option.value === view)?.label ?? ''
  const sizeName = (size: string) => sizeOptions.find((option) => option.value === size)?.label ?? ''
  return (
    <>
      <Group title="Cover size" description="How large covers are on this shelf.">
        <Rows>
          <For each={sizePlaces}>
            {(entry) => (
              <Row
                label={entry.label}
                description={
                  props.shelf.sizes[entry.place] === 'default'
                    ? `The default is ${sizeName(defaults().sizes[entry.place]).toLowerCase()}`
                    : undefined
                }
              >
                <Choice
                  label={`Cover size, ${entry.label}`}
                  value={props.shelf.sizes[entry.place]}
                  options={sizeChoices}
                  onChange={(size) => props.onChange({ sizes: { [entry.place]: size } })}
                />
              </Row>
            )}
          </For>
        </Rows>
      </Group>
      <Group title="Views" description="How this shelf shows its lists.">
        <Rows>
          <For each={tabs}>
            {(tab) => (
              <Row
                label={tabNames[tab]}
                description={
                  props.shelf.progress.views[tab] === 'default'
                    ? `The default is ${defaultName(defaults().views[tab])}`
                    : undefined
                }
              >
                <Choice
                  label={tabNames[tab]}
                  value={props.shelf.progress.views[tab]}
                  options={layoutChoices}
                  onChange={(view) => props.onChange({ progress: { views: { [tab]: view } } })}
                />
              </Row>
            )}
          </For>
        </Rows>
      </Group>
      <Group title="Glass3D">
        <SwitchRow
          label="Follow the default"
          description="What you choose for Glass3D under Settings, Views."
          class={props.shelf.progress.glass ? 'mb-6 pt-0' : 'py-0'}
          checked={props.shelf.progress.glass === null}
          onChange={(follow) => props.onChange({ progress: { glass: follow ? null : defaults().glass } })}
        />
        <Show when={props.shelf.progress.glass}>
          {(glass) => (
            <>
              <Loading>
                <GlassPreview look={glass()} media={props.media} />
              </Loading>
              <GlassFields
                value={glass()}
                onChange={(change) => props.onChange({ progress: { glass: change } })}
              />
            </>
          )}
        </Show>
      </Group>
      <Group title="TheBox">
        <SwitchRow
          label="Follow the default"
          description="What you choose for TheBox under Settings, Views."
          class={props.shelf.progress.boxes ? 'mb-6 pt-0' : 'py-0'}
          checked={props.shelf.progress.boxes === null}
          onChange={(follow) => props.onChange({ progress: { boxes: follow ? null : defaults().boxes } })}
        />
        <Show when={props.shelf.progress.boxes}>
          {(boxes) => (
            <>
              <Loading>
                <BoxPreview look={boxes()} media={props.media} />
              </Loading>
              <BoxFields
                value={boxes()}
                onChange={(change) => props.onChange({ progress: { boxes: change } })}
              />
            </>
          )}
        </Show>
      </Group>
    </>
  )
}
