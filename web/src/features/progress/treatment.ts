import type { GlassSettings, GlassTreatment, Media } from '~/api/types'

const treatments: readonly GlassTreatment[] = ['studio', 'optical', 'echo']

/** With mixed treatments, each title keeps the same one across reloads. */
export function treatmentOf(glass: GlassSettings, media: Media, id: number): GlassTreatment {
  if (!glass.randomTreatment) return glass.treatment
  let hash = 2166136261
  for (const character of `${media}:${id}`) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
  return treatments[(hash >>> 0) % treatments.length]!
}
