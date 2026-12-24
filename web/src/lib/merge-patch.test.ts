import { expect, test } from 'vitest'
import { mergePatch } from './merge-patch'

test('changes nested values and leaves the original alone', () => {
  const original = { theme: 'noir', shelves: { tv: { enabled: false, countries: ['US'] } } }
  const next = mergePatch(original, { shelves: { tv: { countries: ['GB'] } } })
  expect(next).toEqual({ theme: 'noir', shelves: { tv: { enabled: false, countries: ['GB'] } } })
  expect(original.shelves.tv.countries).toEqual(['US'])
})

test('null removes entries but clears shelf overrides', () => {
  expect(mergePatch({ badges: { imdb: 1, tmdb: 2 } }, { badges: { imdb: null } })).toEqual({
    badges: { tmdb: 2 },
  })
  expect(mergePatch({ glass: { highlight: true } }, { glass: null })).toEqual({ glass: null })
})
