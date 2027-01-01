/*
 * How a dropped title is broken. That is drawn from its number, so that the same
 * one is always broken in the same way.
 */

type Point = readonly [x: number, y: number]

/** Numbers from 0 to 1, always the same ones for the same seed. */
function seeded(seed: number) {
  let state = Math.imul(seed + 1, 2_654_435_761) >>> 0
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 2_246_822_519) + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

const line = (points: readonly Point[]) =>
  `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`

/**
 * Cracks that run from where something hit the glass, in the upper right of an
 * area that is 100 wide, and the finer ones between them.
 */
export function cracksOf(seed: number) {
  const random = seeded(seed)
  const count = 9
  const origin: Point = [74 + random() * 8, 17 + random() * 7]
  const rays = Array.from({ length: count }, (_, index) => {
    const points = [origin]
    let angle = ((index + (random() - 0.5) * 0.7) / count) * 2 * Math.PI
    const steps = 3 + Math.floor(random() * 4)
    for (let step = 0; step < steps; step++) {
      angle += (random() - 0.5) * 0.55
      const length = (4.5 + random() * 6) * (1 + step * 0.35)
      const [x, y] = points.at(-1)!
      points.push([x + Math.cos(angle) * length, y + Math.sin(angle) * length])
    }
    return points
  })
  const between = rays.flatMap((ray, index) => {
    const next = rays[(index + 1) % count]!
    return [1, 2].flatMap((at) => (random() > at * 0.3 ? [line([ray[at]!, next[at]!])] : []))
  })
  return { rays: rays.map(line).join(''), between: between.join('') }
}

/** A cover is 100 wide and this high here. */
export const COVER = 150

/** A line that is torn and not cut, from one point to another. */
function ragged(from: Point, to: Point, random: () => number): Point[] {
  let points: Point[] = [from, to]
  for (let level = 0, reach = 10; level < 6; level++, reach *= 0.56) {
    points = points.flatMap((point, index) => {
      const next = points[index + 1]
      if (!next) return [point]
      const [dx, dy] = [next[0] - point[0], next[1] - point[1]]
      const off = ((random() - 0.5) * 2 * reach) / (Math.hypot(dx, dy) || 1)
      return [point, [(point[0] + next[0]) / 2 - dy * off, (point[1] + next[1]) / 2 + dx * off]]
    })
  }
  return points
}

/**
 * Two pieces of a cover, as shapes for `clip-path`. The tear goes from the upper
 * edge to the right one. The white of the paper, which each piece shows along
 * it, reaches a little further than what is printed.
 */
export function tearOf(seed: number) {
  const random = seeded(seed)
  const tear = ragged([20 + random() * 12, -2], [102, 78 + random() * 14], random)
  const aside = (by: number) =>
    tear.map(([x, y]): Point => {
      const off = by * (0.55 + random() * 0.9)
      return [x + 0.77 * off, y - 0.64 * off]
    })
  const shape = (...points: Point[]) =>
    `polygon(${points.map(([x, y]) => `${x.toFixed(2)}% ${((y / COVER) * 100).toFixed(2)}%`).join(',')})`
  const lower = (edge: Point[]) => shape(...edge, [102, COVER + 2], [-2, COVER + 2], [-2, -2])
  const upper = (edge: Point[]) => shape(...edge, [102, -2])
  return [
    { print: lower(tear), paper: lower(aside(2.1)), turn: -0.5 - random() * 0.5 },
    { print: upper(tear), paper: upper(aside(-1.5)), turn: 1.2 + random() * 1.4 },
  ]
}

/** A hole that was burnt into the upper right of a cover, from the stain around it to its edge. */
export function burnOf(seed: number) {
  const random = seeded(seed)
  const [x, y] = [66 + random() * 10, 46 + random() * 10]
  const waves = Array.from({ length: 4 }, (_, index) => ({
    count: index + 2,
    start: random() * 2 * Math.PI,
    height: 0.16 / (index + 1),
  }))
  const around = (size: number, grain: number) => {
    const points = Array.from({ length: 72 }, (_, index): Point => {
      const angle = (index / 72) * 2 * Math.PI
      const wave = waves.reduce(
        (sum, { count, start, height }) => sum + Math.sin(angle * count + start) * height,
        1,
      )
      const reach = size * wave + (random() - 0.5) * grain
      return [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach]
    })
    return `${line(points)}Z`
  }
  return { stain: around(28, 1), char: around(21.5, 2.2), ember: around(17.4, 1.3), hole: around(16.8, 1.3) }
}
