import { For, Loading } from 'solid-js'
import type { CoverSize, DialogLook, LandingLook, Tab } from '~/api/types'
import { layoutOptions } from '~/features/progress/looks'
import { changeSettings, settings } from '~/lib/session'
import { BoxFields, GlassFields } from './looks'
import { Choice, Group, Row, Rows, type ChoiceOption } from './parts'
import {
  BoxPreview,
  CompactPreview,
  DialogPreview,
  GlassPreview,
  LandingPreview,
  PosterPreview,
  SizePreview,
} from './previews'

export const tabNames: Record<Tab, string> = {
  current: 'In progress',
  stash: 'Stash',
  upcoming: 'Upcoming',
  completed: 'Completed',
}

export const tabs = Object.keys(tabNames) as Tab[]

export const sizeOptions: readonly ChoiceOption<CoverSize>[] = [
  { value: 's', label: 'Small' },
  { value: 'm', label: 'Medium' },
  { value: 'l', label: 'Large' },
  { value: 'xl', label: 'Extra large' },
]

export const sizePlaces = [
  { place: 'timeline', label: 'Timeline', description: 'Also on Today.' },
  { place: 'progress', label: 'Progress', description: 'In every view, from Compact to TheBox.' },
] as const

const dialogLooks: readonly { value: DialogLook; label: string; description: string }[] = [
  {
    value: 'wide',
    label: 'Low and wide',
    description: 'Saves the most height. The facts have their own column.',
  },
  { value: 'column', label: 'Side column', description: 'The buttons are below the cover.' },
  { value: 'letterhead', label: 'Letterhead', description: 'The name leads, with a small cover beside it.' },
  { value: 'overhang', label: 'Overhang', description: 'The cover reaches over the edge.' },
]

const landingLooks: readonly { value: LandingLook; label: string; description: string }[] = [
  { value: 'heartbeat', label: 'Heartbeat', description: 'Two beats, and two quieter ones.' },
  { value: 'date', label: 'From the date', description: 'A line leads from the day to the cover.' },
  { value: 'light', label: 'Own light', description: 'The cover shines in its own colours.' },
  { value: 'wave', label: 'Wave', description: 'The covers around it give way.' },
  { value: 'down', label: 'Set down', description: 'It is lifted out and put back.' },
  { value: 'trace', label: 'Drawn around', description: 'A light runs once around the edge.' },
]

export function Views() {
  const layout = () => settings().layout
  return (
    <>
      <Group
        title="Opening a title"
        description="What happens when you press a cover. Where there is little room, it is always a panel. A game you are playing shows its play time and achievements in the look you choose."
      >
        <Choice
          label="Opening a title"
          value={layout().details}
          options={[
            { value: 'dialog', label: 'Dialog', icon: 'icon-[lucide--book-open]' },
            { value: 'panel', label: 'Side panel', icon: 'icon-[lucide--panel-right]' },
          ]}
          onChange={(details) => void changeSettings({ layout: { details } })}
        />
        <DialogLooks />
      </Group>
      <Group title="Cover size" description="For all shelves. A shelf can choose its own in its settings.">
        <Rows>
          <For each={sizePlaces}>
            {(entry) => (
              <Row label={entry.label} description={entry.description}>
                <Choice
                  label={`Cover size, ${entry.label}`}
                  value={layout().sizes[entry.place]}
                  options={sizeOptions}
                  onChange={(size) => void changeSettings({ layout: { sizes: { [entry.place]: size } } })}
                />
              </Row>
            )}
          </For>
        </Rows>
        <Loading>
          <SizePreview />
        </Loading>
      </Group>
      <Group
        title="Landing on a timeline"
        description="How a title is pointed out when you go to its day, such as from Progress or a search."
      >
        <LandingLooks />
        <Loading>
          <LandingPreview look={layout().landing} />
        </Loading>
      </Group>
      <Group
        title="Default views"
        description="How Progress shows its lists. A shelf can choose its own in its settings."
      >
        <Rows>
          <For each={tabs}>
            {(tab) => (
              <Row label={tabNames[tab]}>
                <Choice
                  label={tabNames[tab]}
                  value={layout().views[tab]}
                  options={layoutOptions}
                  onChange={(view) => void changeSettings({ layout: { views: { [tab]: view } } })}
                />
              </Row>
            )}
          </For>
        </Rows>
      </Group>
      <Group title="Compact" description="Wide cards that show the middle of a cover.">
        <Loading>
          <CompactPreview />
        </Loading>
        <Rows>
          <Row
            label="Pointing at a card"
            description="It opens and shows the whole cover, or it stays closed and the picture follows the pointer a little."
          >
            <Choice
              label="Pointing at a card"
              value={layout().compact}
              options={[
                { value: 'open', label: 'Opens up' },
                { value: 'follow', label: 'Soft follow' },
              ]}
              onChange={(compact) => void changeSettings({ layout: { compact } })}
            />
          </Row>
        </Rows>
      </Group>
      <Group title="Posters" description="Whole covers, with the date at their lower edge.">
        <Loading>
          <PosterPreview />
        </Loading>
        <Rows>
          <Row
            label="Play time of games"
            description="In one pill with the date, in a lens on the cover, or under the name. Compact cards and TheBox always use the lens."
          >
            <Choice
              label="Play time of games"
              value={layout().playtime}
              options={[
                { value: 'pill', label: 'One pill' },
                { value: 'lens', label: 'Lens' },
                { value: 'name', label: 'Under the name' },
              ]}
              onChange={(playtime) => void changeSettings({ layout: { playtime } })}
            />
          </Row>
        </Rows>
      </Group>
      <Group title="Glass3D" description="Covers cast in blocks of glass.">
        <Loading>
          <GlassPreview look={layout().glass} />
        </Loading>
        <GlassFields
          value={layout().glass}
          onChange={(glass) => void changeSettings({ layout: { glass } })}
        />
      </Group>
      <Group title="TheBox" description="Titles kept in boxes on a shelf.">
        <Loading>
          <BoxPreview look={layout().boxes} />
        </Loading>
        <BoxFields value={layout().boxes} onChange={(boxes) => void changeSettings({ layout: { boxes } })} />
      </Group>
    </>
  )
}

function LandingLooks() {
  return (
    <fieldset class="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <legend class="sr-only">Landing on a timeline</legend>
      <For each={landingLooks}>
        {(look) => (
          <label class="relative cursor-pointer rounded-lg border px-4 py-3 outline-offset-2 outline-highlight transition-colors hover:bg-wash has-checked:bg-wash has-checked:outline-2 has-focus-visible:outline-4">
            <input
              type="radio"
              name="landing-look"
              class="unseen-input"
              value={look.value}
              checked={settings().layout.landing === look.value}
              onChange={() => void changeSettings({ layout: { landing: look.value } })}
            />
            <span class="block text-sm font-medium">{look.label}</span>
            <span class="mt-0.5 block text-[0.8125rem] text-muted">{look.description}</span>
          </label>
        )}
      </For>
    </fieldset>
  )
}

function DialogLooks() {
  const layout = () => settings().layout
  return (
    <fieldset
      class="mt-6 grid grid-cols-2 gap-x-5 gap-y-6 transition-opacity xl:grid-cols-4 disabled:opacity-45"
      disabled={layout().details !== 'dialog'}
    >
      <legend class="sr-only">Look of the dialog</legend>
      <For each={dialogLooks}>
        {(look) => (
          <label class="relative cursor-pointer has-disabled:cursor-not-allowed">
            <input
              type="radio"
              name="dialog-look"
              class="peer unseen-input"
              value={look.value}
              checked={layout().dialog === look.value}
              onChange={() => void changeSettings({ layout: { dialog: look.value } })}
            />
            <span
              class="@container relative block aspect-[76/42] overflow-hidden rounded-lg border bg-wash outline-offset-3 outline-highlight peer-checked:outline-2 peer-focus-visible:outline-4"
              aria-hidden="true"
            >
              <Loading>
                <DialogPreview look={look.value} />
              </Loading>
            </span>
            <span class="mt-3 block text-sm font-medium">{look.label}</span>
            <span class="block text-[0.8125rem] text-muted">{look.description}</span>
          </label>
        )}
      </For>
    </fieldset>
  )
}
