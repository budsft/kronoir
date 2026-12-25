import { For, Loading } from 'solid-js'
import type { CoverSize, Tab } from '~/api/types'
import { layoutOptions } from '~/features/progress/looks'
import { changeSettings, settings } from '~/lib/session'
import { BoxFields, GlassFields } from './looks'
import { Choice, Group, Row, Rows, type ChoiceOption } from './parts'
import { BoxPreview, GlassPreview, SizePreview } from './previews'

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

export function Views() {
  const layout = () => settings().layout
  return (
    <>
      <Group title="Opening a title" description="What happens when you press a cover.">
        <Choice
          label="Opening a title"
          value={layout().details}
          options={[
            { value: 'dialog', label: 'Dialog', icon: 'icon-[lucide--book-open]' },
            { value: 'panel', label: 'Side panel', icon: 'icon-[lucide--panel-right]' },
          ]}
          onChange={(details) => void changeSettings({ layout: { details } })}
        />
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
