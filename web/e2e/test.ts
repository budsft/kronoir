import { spawn, type ChildProcess } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as base, expect, request, type APIRequestContext, type Page } from '@playwright/test'
import type { Media, ProgressItem, ProgressPage, Status, Tab } from '../src/api/types'
import { demo, root } from './paths'

export { expect }

/** Unrolls the menu and gives what is in it. */
export async function menu(page: Page) {
  await page.getByRole('button', { name: 'Menu' }).click()
  return page.getByRole('navigation', { name: 'Main' })
}

/** The body is JSON, or the bytes of a picture. */
type Answer = { status?: number; body?: unknown }

const countries = [
  { iso_3166_1: 'JP', english_name: 'Japan' },
  { iso_3166_1: 'GB', english_name: 'United Kingdom' },
]
const languages = [
  { iso_639_1: 'en', english_name: 'English' },
  { iso_639_1: 'ja', english_name: 'Japanese' },
]

/** Stands in for every provider. Without an answer it knows nothing. */
class Providers {
  readonly asked: string[] = []
  private answers: { match: string; answer: Answer }[] = [
    { match: '/tmdb/configuration/countries', answer: { body: countries } },
    { match: '/tmdb/configuration/languages', answer: { body: languages } },
  ]
  private constructor(private server: HttpServer) {}

  static async start() {
    const server = createServer((incoming, response) => {
      const url = incoming.url ?? '/'
      providers.asked.push(url)
      const { status = 200, body = {} } = providers.answers.findLast(({ match }) => url.startsWith(match))
        ?.answer ?? { status: 404 }
      if (Buffer.isBuffer(body)) response.writeHead(status, { 'content-type': 'image/png' }).end(body)
      else response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    })
    const providers = new Providers(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return providers
  }

  get origin() {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  /** Answers every request whose path starts like this. The latest rule wins. */
  answer(match: string, answer: Answer) {
    this.answers.push({ match, answer })
  }

  stop() {
    this.server.closeAllConnections()
    this.server.close()
  }
}

/** The browser is in the same one, so both agree on what today is. */
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone

/** One running Kronoir with its own data, and a signed-in way to talk to it. */
export class Kronoir {
  constructor(
    readonly url: string,
    readonly api: APIRequestContext,
    readonly providers: Providers,
  ) {}

  async get<T>(path: string): Promise<T> {
    const response = await this.api.get(`/api${path}`, { headers: { 'x-timezone': timezone } })
    expect(response.ok(), `${path} answered ${response.status()}`).toBe(true)
    return (await response.json()) as T
  }

  async settings(patch: object) {
    const response = await this.api.patch('/api/settings', { data: patch })
    expect(response.ok(), await response.text()).toBe(true)
  }

  /** The titles of a list, in the order the page shows them. */
  async titles(media: Media, tab: Tab = 'current'): Promise<ProgressItem[]> {
    const page = await this.get<ProgressPage>(`/progress/${media}?tab=${tab}`)
    return [...page.airing.items, ...page.main.items]
  }

  async track(media: Media, id: number, from: Status, to: Status) {
    const response = await this.api.put(`/api/library/${media}/${id}/status`, { data: { from, to } })
    expect(response.ok(), await response.text()).toBe(true)
  }
}

async function startServer(data: string, providers: Providers) {
  const child: ChildProcess = spawn(`${root}target/debug/kronoir`, [], {
    // Outside the repository, so that its .env is never read.
    cwd: data,
    env: {
      PATH: process.env.PATH,
      TZ: 'UTC',
      NO_COLOR: '1',
      KRONOIR_BIND: '127.0.0.1:0',
      KRONOIR_DATA_DIR: data,
      KRONOIR_JOBS: 'off',
      KRONOIR_FAKE_PROVIDERS: providers.origin,
      TMDB_ACCESS_TOKEN: 'test',
      IGDB_CLIENT_ID: 'test',
      IGDB_CLIENT_SECRET: 'test',
      OMDB_API_KEY: 'test',
      TVDB_API_KEY: 'test',
      STEAMGRIDDB_API_KEY: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  const url = await new Promise<string>((resolve, reject) => {
    const read = (chunk: Buffer) => {
      log += chunk.toString()
      const address = /address=(\S+)/.exec(log)?.[1]
      if (address) resolve(`http://${address}`)
    }
    child.stdout?.on('data', read)
    child.stderr?.on('data', read)
    child.once('exit', (code) => reject(new Error(`Kronoir stopped with ${code}:\n${log}`)))
  })
  const stop = () =>
    new Promise<void>((resolve) => {
      child.removeAllListeners('exit')
      child.once('exit', () => resolve())
      child.kill('SIGTERM')
      // Event streams of open pages keep a server from ending by itself.
      setTimeout(() => child.kill('SIGKILL'), 500).unref()
    })
  return { url, stop }
}

type Fixtures = {
  kronoir: Kronoir
  /** Fails the test on errors and warnings in the browser's console. */
  quietConsole: void
}

/** Every test gets a fresh server with its own copy of the demo data. */
export const test = base.extend<Fixtures>({
  // Playwright reads from the pattern which fixtures this one needs.
  // eslint-disable-next-line no-empty-pattern
  kronoir: async ({}, use) => {
    const data = mkdtempSync(join(tmpdir(), 'kronoir-e2e-'))
    cpSync(demo, data, { recursive: true })
    const providers = await Providers.start()
    const { url, stop } = await startServer(data, providers)
    const api = await request.newContext({ baseURL: url })
    const signedIn = await api.post('/api/login', { data: account })
    expect(signedIn.ok(), await signedIn.text()).toBe(true)
    await use(new Kronoir(url, api, providers))
    await api.dispose()
    await stop()
    providers.stop()
    rmSync(data, { recursive: true, force: true })
  },
  baseURL: async ({ kronoir }, use) => use(kronoir.url),
  storageState: async ({ kronoir }, use) => use(await kronoir.api.storageState()),
  quietConsole: [
    async ({ page }, use, info) => {
      const problems: string[] = []
      page.on('pageerror', (error) => problems.push(error.message))
      page.on('console', (message) => {
        if (!['error', 'warning'].includes(message.type())) return
        const { pathname } = new URL(message.location().url || 'http://-/')
        problems.push(message.text() + (pathname === '/' ? '' : ` (${pathname})`))
      })
      await use()
      // A test that provokes a refused request says so.
      const expected = info.annotations
        .filter(({ type }) => type === 'console')
        .map(({ description }) => description)
      const unexpected = problems
        .filter((problem) => !expected.some((part) => problem.includes(part ?? '')))
        .map((problem) => problem.split('\n').slice(0, 2).join(' '))
      expect([...new Set(unexpected)]).toEqual([])
    },
    { auto: true },
  ],
})

export const account = { username: 'demo', password: 'demo demo demo' }

/** Marks a console message that belongs to what the test is about. */
export const expectConsole = (text: string) =>
  test.info().annotations.push({ type: 'console', description: text })
