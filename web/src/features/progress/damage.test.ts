import { expect, test } from 'vitest'
import { burnOf, cracksOf, tearOf } from './damage'

const ids = Array.from({ length: 200 }, (_, index) => index * 37)

test('a title is always broken in the same way, and each in its own', () => {
  for (const break_ of [cracksOf, tearOf, burnOf]) {
    expect(break_(7)).toEqual(break_(7))
    expect(new Set(ids.map((id) => JSON.stringify(break_(id)))).size).toBe(ids.length)
  }
})

test('the name below the cover stays whole', () => {
  /** How far down something reaches, from 0 to 1. */
  const lowest = (path: string, height: number) =>
    Math.max(...[...path.matchAll(/(-?[\d.]+)%? (-?[\d.]+)/g)].map(([, , y]) => Number(y))) / height
  for (const id of ids) {
    expect(lowest(tearOf(id)[1]!.print, 100)).toBeLessThan(0.72)
    expect(lowest(burnOf(id).stain, 150)).toBeLessThan(0.72)
  }
})
