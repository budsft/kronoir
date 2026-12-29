import type { Layout, Media } from '~/api/types'
import type { IconOption } from '~/components/ui/icon-choice'
import { settings } from '~/lib/session'

export const layoutOptions: readonly IconOption<Layout>[] = [
  { value: 'compact', label: 'Compact', icon: 'icon-[lucide--rectangle-horizontal]' },
  { value: 'poster', label: 'Posters', icon: 'icon-[lucide--rectangle-vertical]' },
  { value: 'glass', label: 'Glass3D', icon: 'icon-[lucide--gem]' },
  { value: 'boxes', label: 'TheBox', icon: 'icon-[lucide--package-open]' },
]

/** A shelf's own Glass3D settings, or the defaults for all shelves. */
export const glassOf = (media: Media) => settings().shelves[media].progress.glass ?? settings().layout.glass

/** A shelf's own TheBox settings, or the defaults for all shelves. */
export const boxesOf = (media: Media) => settings().shelves[media].progress.boxes ?? settings().layout.boxes
