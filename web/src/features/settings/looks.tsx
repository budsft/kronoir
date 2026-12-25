import type { BoxSettings, GlassSettings, LayoutChoice, SizeChoice } from '~/api/types'
import { SwitchRow } from '~/components/ui/switch'
import { layoutOptions } from '~/features/progress/looks'
import { Choice, Row, Rows, type ChoiceOption } from './parts'

export const layoutChoices: readonly ChoiceOption<LayoutChoice>[] = [
  { value: 'default', label: 'Default' },
  ...layoutOptions,
]

export const sizeChoices: readonly ChoiceOption<SizeChoice>[] = [
  { value: 'default', label: 'Default' },
  { value: 's', label: 'S' },
  { value: 'm', label: 'M' },
  { value: 'l', label: 'L' },
  { value: 'xl', label: 'XL' },
]

type Fields<T> = { value: T; onChange: (change: Partial<T>) => void }

export function GlassFields(props: Fields<GlassSettings>) {
  return (
    <Rows>
      <SwitchRow
        label="Mix all treatments"
        description="Every title gets one of the three and keeps it."
        checked={props.value.randomTreatment}
        onChange={(randomTreatment) => props.onChange({ randomTreatment })}
      />
      <Row label="Treatment" description="How the block bends and reflects the cover inside it.">
        <Choice
          label="Treatment"
          value={props.value.treatment}
          disabled={props.value.randomTreatment}
          options={[
            { value: 'studio', label: 'Studio reflection' },
            { value: 'optical', label: 'Optical depth' },
            { value: 'echo', label: 'Internal reflections' },
          ]}
          onChange={(treatment) => props.onChange({ treatment })}
        />
      </Row>
      <SwitchRow
        label="Light behind the glass"
        description="It comes up behind the block you point at."
        checked={props.value.highlight}
        onChange={(highlight) => props.onChange({ highlight })}
      />
      <Row label="Colour of the light">
        <Choice
          label="Colour of the light"
          value={props.value.highlightColor}
          disabled={!props.value.highlight}
          options={[
            { value: 'theme', label: 'Theme' },
            { value: 'cover', label: 'Cover' },
            { value: 'warm', label: 'Warm' },
            { value: 'cool', label: 'Cool' },
          ]}
          onChange={(highlightColor) => props.onChange({ highlightColor })}
        />
      </Row>
    </Rows>
  )
}

export function BoxFields(props: Fields<BoxSettings>) {
  return (
    <Rows>
      <SwitchRow
        label="Shelves"
        description="Boxes stand on boards. Without them, each stands on its own."
        checked={props.value.shelving}
        onChange={(shelving) => props.onChange({ shelving })}
      />
      <Row label="View of the shelves">
        <Choice
          label="View of the shelves"
          value={props.value.shelfVersion}
          disabled={!props.value.shelving}
          options={[
            { value: 'a', label: 'From the side' },
            { value: 'b', label: 'Straight on' },
          ]}
          onChange={(shelfVersion) => props.onChange({ shelfVersion })}
        />
      </Row>
      <Row label="Boards">
        <Choice
          label="Boards"
          value={props.value.shelfMaterial}
          disabled={!props.value.shelving}
          options={[
            { value: 'wood', label: 'Wood' },
            { value: 'metal', label: 'Metal' },
          ]}
          onChange={(shelfMaterial) => props.onChange({ shelfMaterial })}
        />
      </Row>
      <Row label="Opening a box" description="The keyboard opens boxes in every mode.">
        <Choice
          label="Opening a box"
          value={props.value.opening}
          options={[
            { value: 'hover', label: 'Point, then press' },
            { value: 'click', label: 'Press' },
            { value: 'drag', label: 'Pull it out' },
          ]}
          onChange={(opening) => props.onChange({ opening })}
        />
      </Row>
      <SwitchRow
        label="Turn the case by dragging"
        description="Otherwise it follows the pointer by itself."
        checked={props.value.draggable}
        onChange={(draggable) => props.onChange({ draggable })}
      />
    </Rows>
  )
}
