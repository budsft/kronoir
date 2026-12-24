import { For, Loading } from 'solid-js'
import type { Tab } from '~/api/types'
import { layoutOptions } from '~/features/progress/looks'
import { changeSettings, settings } from '~/lib/session'
import { BoxFields, GlassFields } from './looks'
import { Choice, Group, Row, Rows } from './parts'
import { BoxPreview, GlassPreview } from './previews'

export const tabNames: Record<Tab, string> = {
  current: 'In progress',
  stash: 'Stash',
  upcoming: 'Upcoming',
  completed: 'Completed',
}

export const tabs = Object.keys(tabNames) as Tab[]

export function Views() {
  const layout = () => settings().layout
  return (
    <>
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
      <Group title="TheBox" description="Titles kept in labelled archive boxes.">
        <Loading>
          <BoxPreview look={layout().boxes} />
        </Loading>
        <BoxFields value={layout().boxes} onChange={(boxes) => void changeSettings({ layout: { boxes } })} />
      </Group>
    </>
  )
}
