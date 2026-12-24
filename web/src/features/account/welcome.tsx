import { createSignal, Show } from 'solid-js'
import { errorMessage, post } from '~/api/client'
import { Logo } from '~/components/logo'
import { Button } from '~/components/ui/button'
import { Field, Input } from '~/components/ui/field'
import { refreshSession } from '~/lib/session'

/** Creates the owner account on a new server, and signs in after that. */
export function Welcome(props: { firstRun: boolean }) {
  const [problem, setProblem] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const submit = async (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault()
    const input = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setProblem('')
    try {
      await post(props.firstRun ? '/setup' : '/login', input)
      await refreshSession()
    } catch (error) {
      setProblem(errorMessage(error))
      setBusy(false)
    }
  }
  return (
    <main class="grid min-h-dvh lg:grid-cols-[1fr_minmax(26rem,38rem)]">
      <Dial />
      <div class="flex flex-col justify-center px-6 py-12 sm:px-14 lg:border-l">
        <div class="mx-auto w-full max-w-sm">
          <Logo class="size-10 lg:hidden" />
          <h1 class="display mt-8 text-5xl lg:mt-0">{props.firstRun ? 'Set up Kronoir' : 'Welcome back'}</h1>
          <p class="mt-4 text-muted">
            {props.firstRun
              ? 'Create the one account this Kronoir will have. The setup code is in the server log, so only someone with access to the server can do this.'
              : 'Sign in to see what is on today.'}
          </p>
          <form class="mt-9 grid gap-5" onSubmit={(event) => void submit(event)}>
            <Show when={props.firstRun}>
              <Field label="Setup code" hint="Two groups of four, such as ABCD-2345.">
                {({ id, describedBy }) => (
                  <Input
                    id={id}
                    aria-describedby={describedBy}
                    name="code"
                    required
                    autocomplete="off"
                    autocapitalize="characters"
                    spellcheck={false}
                    class="figures uppercase tracking-wider"
                  />
                )}
              </Field>
            </Show>
            <Field label="Name">
              {({ id }) => (
                <Input
                  id={id}
                  name="username"
                  required
                  maxlength={64}
                  autocomplete="username"
                  autocapitalize="none"
                  spellcheck={false}
                />
              )}
            </Field>
            <Field label="Password" hint={props.firstRun ? 'At least 10 characters.' : undefined}>
              {({ id, describedBy }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  name="password"
                  type="password"
                  required
                  minlength={props.firstRun ? 10 : undefined}
                  autocomplete={props.firstRun ? 'new-password' : 'current-password'}
                />
              )}
            </Field>
            <p role="alert" class="min-h-5 text-sm text-danger">
              {problem()}
            </p>
            <Button type="submit" disabled={busy()} class="w-full">
              {props.firstRun ? 'Create account' : 'Sign in'}
            </Button>
          </form>
        </div>
      </div>
    </main>
  )
}

/** The day as a clock face, with the hand at the current time. */
function Dial() {
  const now = new Date()
  const turn = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 360
  return (
    <div class="relative hidden overflow-hidden lg:block" aria-hidden="true">
      <svg
        viewBox="0 0 800 800"
        class="absolute left-1/2 top-1/2 size-[min(86vh,52vw)] -translate-x-1/2 -translate-y-1/2"
      >
        {Array.from({ length: 96 }, (_, index) => (
          <line
            x1="400"
            x2="400"
            y1="24"
            y2={index % 24 === 0 ? 84 : index % 4 === 0 ? 58 : 40}
            stroke="currentColor"
            stroke-width={index % 4 === 0 ? 2 : 1}
            opacity={index % 4 === 0 ? 0.9 : 0.4}
            transform={`rotate(${index * 3.75} 400 400)`}
          />
        ))}
        <line
          x1="400"
          x2="400"
          y1="400"
          y2="110"
          stroke="var(--now)"
          stroke-width="3"
          transform={`rotate(${turn} 400 400)`}
        />
        <circle cx="400" cy="400" r="9" fill="currentColor" />
        <text x="400" y="560" text-anchor="middle" fill="currentColor" class="display" font-size="64">
          Kronoir
        </text>
      </svg>
    </div>
  )
}
