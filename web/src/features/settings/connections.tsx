import { useQuery } from '@tanstack/solid-query'
import { createSignal, For, Show } from 'solid-js'
import { errorMessage, post, remove } from '~/api/client'
import { queryClient, tokensQuery } from '~/api/queries'
import type { ApiToken, CreatedToken, Scope } from '~/api/types'
import { Async, Skeleton } from '~/components/shell/page'
import { Button } from '~/components/ui/button'
import { Field, Input } from '~/components/ui/field'
import { Select } from '~/components/ui/select'
import { SwitchRow } from '~/components/ui/switch'
import { now } from '~/lib/clock'
import { copy } from '~/lib/copy'
import { formatInstant, since } from '~/lib/dates'
import { notify, notifyError } from '~/lib/notify'
import { bootstrap, changeSettings, settings } from '~/lib/session'
import { Group } from './parts'

const scopes: readonly { value: Scope; label: string; description: string }[] = [
  {
    value: 'ingest',
    label: 'Upload',
    description: 'Sends play sessions and achievements. This is what Krotrek needs.',
  },
  { value: 'read', label: 'Read', description: 'Reads play sessions and achievements.' },
  { value: 'admin', label: 'Everything', description: 'Uploads and reads.' },
]

export function Connections() {
  return (
    <>
      <Group title="Krotrek" description="Records what you play on Steam and sends it here.">
        <ol class="list-decimal space-y-2.5 pl-5 text-sm marker:text-muted">
          <li>Create a token for uploads below.</li>
          <li>
            In Krotrek, enter this address and the token:
            <Copyable value={location.origin} class="mt-2" />
          </li>
          <li>Test the connection there. Your next session shows up on the game’s page.</li>
        </ol>
        <div class="mt-5 max-w-xl border-t pt-2">
          <SwitchRow
            label="Add the games I play"
            description="A game goes to Playing once you play it. One that is stashed or completed stays there, and one you reset or skip after playing it stays out."
            checked={settings().activity.startPlayed}
            onChange={(startPlayed) => void changeSettings({ activity: { startPlayed } })}
          />
        </div>
      </Group>
      <Group title="Tokens" description="Let other programs use the activity API. A token is shown once.">
        <CreateToken />
        <Async problem="The tokens could not be loaded" fallback={<Skeleton class="mt-6 h-16" />}>
          <Tokens />
        </Async>
      </Group>
      <Group title="Sources" description="Keys are set on the server, in its environment.">
        <Sources />
      </Group>
    </>
  )
}

function Copyable(props: { value: string; class?: string }) {
  return (
    <div class={['flex max-w-xl items-center gap-2', props.class]}>
      <code class="min-w-0 flex-1 select-all break-all rounded-md border border-line-strong px-4 py-2 text-[0.8125rem]">
        {props.value}
      </code>
      <Button variant="outline" size="sm" class="h-9" onClick={() => void copy(props.value)}>
        Copy
      </Button>
    </div>
  )
}

function CreateToken() {
  const [scope, setScope] = createSignal<Scope>('ingest')
  const [created, setCreated] = createSignal<CreatedToken | null>(null)
  const [problem, setProblem] = createSignal('')
  const submit = async (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault()
    const form = event.currentTarget
    setProblem('')
    try {
      const name = new FormData(form).get('name')
      setCreated(await post<CreatedToken>('/account/tokens', { name, scope: scope() }))
      form.reset()
      await queryClient.invalidateQueries({ queryKey: ['tokens'] })
    } catch (error) {
      setProblem(errorMessage(error))
    }
  }
  return (
    <>
      <form
        class="grid items-start gap-3 sm:grid-cols-[1fr_11rem_auto]"
        onSubmit={(event) => void submit(event)}
      >
        <Field label="Name" hint="Where it is used, such as Gaming PC." error={problem() || undefined}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              name="name"
              required
              maxlength={80}
              autocomplete="off"
            />
          )}
        </Field>
        <Field label="Allows" hint={scopes.find((option) => option.value === scope())?.description}>
          {() => <Select label="Allows" class="h-10" value={scope()} options={scopes} onChange={setScope} />}
        </Field>
        <Button type="submit" class="sm:mt-[1.6875rem]">
          Create token
        </Button>
      </form>
      <Show when={created()}>
        {(token) => (
          <div class="mt-5 border-y py-5" role="status">
            <p class="text-sm font-medium">
              Copy the token for {token().token.name} now. It is not shown again.
            </p>
            <Copyable value={token().secret} class="mt-3" />
          </div>
        )}
      </Show>
    </>
  )
}

function Tokens() {
  const query = useQuery(() => tokensQuery())
  return (
    <Show when={query.data.length > 0}>
      <ul class="mt-5 divide-y border-t">
        <For each={query.data} keyed={(token) => token.id}>
          {(token) => <Token token={token()} />}
        </For>
      </ul>
    </Show>
  )
}

function Token(props: { token: ApiToken }) {
  const [confirming, setConfirming] = createSignal(false)
  const revoke = async () => {
    if (!confirming()) {
      setConfirming(true)
      return
    }
    try {
      await remove(`/account/tokens/${props.token.id}`)
      notify(`${props.token.name} can no longer connect`)
    } catch (error) {
      notifyError(errorMessage(error))
    }
    await queryClient.invalidateQueries({ queryKey: ['tokens'] })
  }
  return (
    <li class="flex items-center justify-between gap-6 py-3.5">
      <div class="min-w-0">
        <p class="text-sm font-medium">{props.token.name}</p>
        <p class="text-[0.8125rem] text-muted">
          {scopes.find((scope) => scope.value === props.token.scope)?.label}, created{' '}
          {formatInstant(props.token.createdAt)},{' '}
          {props.token.lastUsedAt ? `last used ${since(props.token.lastUsedAt, now())}` : 'never used'}
        </p>
      </div>
      <Button
        variant={confirming() ? 'danger' : 'ghost'}
        size="sm"
        aria-label={`Revoke ${props.token.name}`}
        onClick={() => void revoke()}
        onBlur={() => setConfirming(false)}
      >
        {confirming() ? 'Revoke now?' : 'Revoke'}
      </Button>
    </li>
  )
}

function Sources() {
  const configured = () => bootstrap()?.providers
  const sources = () => [
    { name: 'Tenrai and MyAnimeList', use: 'Anime', key: null, ready: true },
    { name: 'TMDB', use: 'TV and movies', key: 'TMDB_ACCESS_TOKEN', ready: configured()?.tmdb },
    { name: 'IGDB', use: 'Games', key: 'IGDB_CLIENT_ID and IGDB_CLIENT_SECRET', ready: configured()?.igdb },
    {
      name: 'OMDb',
      use: 'IMDb, Rotten Tomatoes and Metacritic scores',
      key: 'OMDB_API_KEY',
      ready: configured()?.omdb,
    },
    {
      name: 'TheTVDB',
      use: 'What counts as a series, and corrected season dates',
      key: 'TVDB_API_KEY',
      ready: configured()?.tvdb,
    },
    {
      name: 'SteamGridDB',
      use: 'Covers of the Steam games you track',
      key: 'STEAMGRIDDB_API_KEY',
      ready: configured()?.steamgriddb,
    },
    { name: 'Steam', use: 'Review counts and achievement pictures', key: null, ready: true },
  ]
  return (
    <ul class="-my-3.5 divide-y">
      <For each={sources()}>
        {(source) => (
          <li class="flex items-center justify-between gap-6 py-3.5">
            <div>
              <p class="text-sm font-medium">{source.name}</p>
              <p class="text-[0.8125rem] text-muted">{source.use}</p>
            </div>
            <p class="whitespace-nowrap text-right text-[0.8125rem]">
              <Show when={source.ready} fallback={<span class="text-danger">Needs {source.key}</span>}>
                <span class="text-muted">{source.key ? 'Key is set' : 'Needs no key'}</span>
              </Show>
            </p>
          </li>
        )}
      </For>
    </ul>
  )
}
