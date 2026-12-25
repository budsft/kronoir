type Point = { x: number; y: number }
/** A piece of stone, and how much light it gets from 0 to 1. */
export type Stone = { path: string; light: number }
export type Hole = {
  opening: string
  dust: string
  contact: string
  cracks: string
  fineCracks: string
  stones: Stone[]
  chips: Stone[]
}

const point = ({ x, y }: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`
const polygon = (points: readonly Point[]) => `M${points.map(point).join('L')}Z`

/**
 * The hole that a board breaks into the wall: a jagged rim of stone around its
 * end, cracks that run away from it, and chips beside them. The same seed
 * always breaks the same way.
 */
export function holeAround(corners: readonly Point[], seed: number): Hole {
  let state = seed + 1
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const next = <T>(list: readonly T[], index: number) => list[(index + 1) % list.length]!
  const area = corners.reduce((sum, a, index) => {
    const b = next(corners, index)
    return sum + a.x * b.y - b.x * a.y
  }, 0)
  const outwards = area > 0 ? 1 : -1
  const edges = corners.map((start, index) => {
    const end = next(corners, index)
    const length = Math.hypot(end.x - start.x, end.y - start.y)
    const along = { x: (end.x - start.x) / length, y: (end.y - start.y) / length }
    return { start, length, along, normal: { x: along.y * outwards, y: -along.x * outwards } }
  })

  const rim: { outer: Point; inner: Point; light: number }[] = []
  const cracks: string[] = []
  const fineCracks: string[] = []
  const chips: Stone[] = []
  for (const [index, edge] of edges.entries()) {
    const previous = edges[(index + edges.length - 1) % edges.length]!
    const corner = { x: previous.normal.x + edge.normal.x, y: previous.normal.y + edge.normal.y }
    const reach = Math.hypot(corner.x, corner.y)
    const atCorner = (distance: number): Point => ({
      x: edge.start.x + (corner.x / reach) * distance,
      y: edge.start.y + (corner.y / reach) * distance,
    })
    /** A point along the edge from 0 to 1, moved out from it and sideways. */
    const at = (along: number, out: number, aside = 0): Point => ({
      x: edge.start.x + edge.along.x * (edge.length * along + aside) + edge.normal.x * out,
      y: edge.start.y + edge.along.y * (edge.length * along + aside) + edge.normal.y * out,
    })
    // Light comes from the upper left.
    const light = 0.2 + Math.max(0, -edge.normal.x * 0.6 - edge.normal.y * 0.8) * 0.55
    rim.push({ outer: atCorner(16 + random() * 5), inner: atCorner(4), light })
    for (const place of [0.17, 0.36, 0.58, 0.79]) {
      const along = place + (random() - 0.5) * 0.07
      rim.push({
        outer: at(along, 7 + random() * 12),
        inner: at(along, 2 + random() * 3),
        light: Math.min(1, light + (random() - 0.5) * 0.3),
      })
    }
    const starts =
      edge.length > 40 ? [0.22 + random() * 0.12, 0.65 + random() * 0.13] : [0.4 + random() * 0.2]
    for (const along of starts) {
      const a = at(along, 13)
      const b = at(along, 23 + random() * 5, -3 + random() * 6)
      const c = at(along, 34 + random() * 6, -6 + random() * 12)
      const d = at(along, 45 + random() * 12, -8 + random() * 16)
      const branch = at(along, 30 + random() * 7, -10 + random() * 20)
      cracks.push(`M${point(a)}L${point(b)}L${point(c)}`)
      fineCracks.push(`M${point(c)}L${point(d)}M${point(b)}L${point(branch)}`)
      if (random() > 0.45) {
        const out = 18 + random() * 9
        const aside = 8 + random() * 6
        const shape = [
          at(along, out, aside),
          at(along, out + 4, aside + 5),
          at(along, out + 8, aside + 2),
          at(along, out + 5, aside - 3),
        ]
        chips.push({ path: polygon(shape), light })
      }
    }
  }

  const middle = corners.reduce(
    (sum, { x, y }) => ({ x: sum.x + x / corners.length, y: sum.y + y / corners.length }),
    { x: 0, y: 0 },
  )
  const dust = rim.map(({ outer }) => {
    const length = Math.hypot(outer.x - middle.x, outer.y - middle.y)
    return {
      x: outer.x + ((outer.x - middle.x) / length) * 5,
      y: outer.y + ((outer.y - middle.y) / length) * 5,
    }
  })
  return {
    opening: polygon(rim.map(({ outer }) => outer)) + polygon(corners),
    dust: polygon(dust) + polygon(corners),
    contact: polygon(rim.map(({ inner }) => inner)),
    cracks: cracks.join(''),
    fineCracks: fineCracks.join(''),
    stones: rim.map((from, index) => {
      const to = next(rim, index)
      return { path: polygon([from.outer, to.outer, to.inner, from.inner]), light: from.light }
    }),
    chips,
  }
}
