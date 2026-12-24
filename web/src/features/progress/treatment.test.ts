import { expect, test } from 'vitest'
import type { GlassSettings } from '~/api/types'
import { treatmentOf } from './treatment'

const glass: GlassSettings = {
  highlight: true,
  highlightColor: 'cover',
  randomTreatment: false,
  treatment: 'echo',
}

test('mixed glass treatments are varied but stable', () => {
  expect(treatmentOf(glass, 'anime', 1)).toBe('echo')
  const mixed = { ...glass, randomTreatment: true }
  const seen = Array.from({ length: 30 }, (_, id) => treatmentOf(mixed, 'game', id))
  expect(new Set(seen)).toEqual(new Set(['studio', 'optical', 'echo']))
  expect(Array.from({ length: 30 }, (_, id) => treatmentOf(mixed, 'game', id))).toEqual(seen)
})
