import { useQuery } from '@tanstack/solid-query'
import { createSignal, For, Show } from 'solid-js'
import { errorMessage, post, remove } from '~/api/client'
import { devicesQuery, queryClient } from '~/api/queries'
import { Async, Skeleton } from '~/components/shell/page'
import { Button } from '~/components/ui/button'
import { Field, Input } from '~/components/ui/field'
import { now } from '~/lib/clock'
import { formatInstant, since } from '~/lib/dates'
import { notify, notifyError } from '~/lib/notify'
import { bootstrap, refreshSession } from '~/lib/session'
import { deviceName } from './devices'
import { Group } from './parts'

export function Account() {
  const name = () => {
    const account = bootstrap()?.account
    return account?.state === 'signed-in' ? account.username : ''
  }
  const signOut = async () => {
    try {
      await post('/logout')
      await refreshSession()
    } catch (error) {
      notifyError(errorMessage(error))
    }
  }
  return (
    <>
      <Group title="Signed in" description="This Kronoir has one account.">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <p class="display text-3xl">{name()}</p>
          <Button variant="outline" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      </Group>
      <Group
        title="Devices"
        description="Everywhere this account is signed in. A device is signed out after 30 days without a visit."
      >
        <Async problem="The devices could not be loaded" fallback={<Skeleton class="h-32" />}>
          <Devices />
        </Async>
      </Group>
      <Group title="Password" description="Changing it signs out every other device.">
        <PasswordForm />
      </Group>
    </>
  )
}

function Devices() {
  const query = useQuery(() => devicesQuery())
  const end = async (path: string, message: string) => {
    try {
      await remove(path)
      notify(message)
    } catch (error) {
      notifyError(errorMessage(error))
    }
    await queryClient.invalidateQueries({ queryKey: ['devices'] })
  }
  return (
    <>
      <ul class="-mt-3.5 divide-y">
        <For each={query.data} keyed={(device) => device.id}>
          {(device) => (
            <li class="flex items-center justify-between gap-6 py-3.5">
              <div class="min-w-0">
                <p class="text-sm font-medium" title={device().userAgent}>
                  {deviceName(device().userAgent)}
                </p>
                <p class="text-[0.8125rem] text-muted">
                  {device().current ? 'This device' : `Last seen ${since(device().lastSeenAt, now())}`},
                  signed in {formatInstant(device().createdAt)}
                </p>
              </div>
              <Show when={!device().current}>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Sign out ${deviceName(device().userAgent)}`}
                  onClick={() => void end(`/account/devices/${device().id}`, 'The device is signed out')}
                >
                  Sign out
                </Button>
              </Show>
            </li>
          )}
        </For>
      </ul>
      <Show when={query.data.length > 2}>
        <Button
          variant="outline"
          size="sm"
          class="mt-3"
          onClick={() => void end('/account/devices', 'Every other device is signed out')}
        >
          Sign out all other devices
        </Button>
      </Show>
    </>
  )
}

function PasswordForm() {
  const [problem, setProblem] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const submit = async (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true)
    setProblem('')
    try {
      await post('/account/password', Object.fromEntries(new FormData(form)))
      form.reset()
      notify('The password is changed')
      await queryClient.invalidateQueries({ queryKey: ['devices'] })
    } catch (error) {
      setProblem(errorMessage(error))
    }
    setBusy(false)
  }
  return (
    <form class="grid max-w-sm gap-4" onSubmit={(event) => void submit(event)}>
      {/* Tells password managers which account this is about. */}
      <input type="text" name="username" autocomplete="username" class="hidden" readonly tabindex="-1" />
      <Field label="Current password">
        {({ id }) => (
          <Input id={id} name="current" type="password" required autocomplete="current-password" />
        )}
      </Field>
      <Field label="New password" hint="At least 10 characters.">
        {({ id, describedBy }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            name="new"
            type="password"
            required
            minlength={10}
            autocomplete="new-password"
          />
        )}
      </Field>
      <Show when={problem()}>
        <p role="alert" class="text-sm text-danger">
          {problem()}
        </p>
      </Show>
      <Button type="submit" class="justify-self-start" disabled={busy()}>
        Change password
      </Button>
    </form>
  )
}
