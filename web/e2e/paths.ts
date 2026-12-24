import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../../', import.meta.url))
/** Demo data every test copies. It is generated anew for each run. */
export const demo = `${root}target/e2e/demo`
