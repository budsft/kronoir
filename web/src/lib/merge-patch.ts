/** The parts of a document to change; lists are replaced as a whole. */
export type Patch<T> = {
  [K in keyof T]?: T[K] extends readonly unknown[]
    ? T[K]
    : T[K] extends object | null
      ? Patch<NonNullable<T[K]>> | null
      : T[K]
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Shelf overrides use null as "follow the default"; elsewhere null removes. */
const nullable = new Set(['glass', 'boxes'])

/** The same merge the server applies, for showing a change right away. */
export function mergePatch(target: unknown, change: unknown): unknown {
  if (!isObject(change)) return change
  const result: Record<string, unknown> = isObject(target) ? { ...target } : {}
  for (const [key, value] of Object.entries(change)) {
    if (value === null && !nullable.has(key)) delete result[key]
    else result[key] = mergePatch(result[key], value)
  }
  return result
}
