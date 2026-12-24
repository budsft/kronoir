import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { demo, root } from './paths'

const run = (command: string, args: string[], options: { cwd?: string; mode?: string } = {}) =>
  execFileSync(command, args, {
    cwd: options.cwd ?? root,
    env: { ...process.env, ...(options.mode && { NODE_ENV: options.mode }) },
    stdio: ['ignore', 'ignore', 'inherit'],
  })

const buildApp = (mode: string) =>
  run('bunx', ['vite', 'build', '--mode', mode, '--logLevel', 'error'], { cwd: `${root}web`, mode })

/**
 * Builds the server and the demo data the tests start from, and the web app
 * for development, so that Solid warns about mistakes. The normal build is
 * back afterwards.
 */
export default function setup() {
  buildApp('development')
  run('cargo', ['build', '--quiet', '--bin', 'kronoir', '--example', 'demo'])
  rmSync(demo, { recursive: true, force: true })
  run(`${root}target/debug/examples/demo`, [demo])
  return () => buildApp('production')
}
