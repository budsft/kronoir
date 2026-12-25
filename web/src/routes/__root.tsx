import { createRootRoute, Outlet } from '@tanstack/solid-router'
import { bindPersistentLayer } from '@ui-sdk/core'
import { createEffect, Loading, Match, onSettled, Switch } from 'solid-js'
import { Toaster } from 'solid-sonner'
import { followEvents } from '~/api/live'
import { queryClient } from '~/api/queries'
import { Navigation } from '~/components/shell/navigation'
import { Welcome } from '~/features/account/welcome'
import { SearchWindow } from '~/features/search/search-window'
import { Peek } from '~/features/title/peek'
import { keepTime } from '~/lib/clock'
import { bootstrap } from '~/lib/session'

export const Route = createRootRoute({ component: Root })

function Root() {
  createEffect(
    () => bootstrap()?.settings?.theme ?? 'system',
    (theme) => {
      document.documentElement.dataset.theme = theme
    },
  )
  const state = () => bootstrap()?.account.state
  // Messages stay above an open dialog, and pressing one does not close it.
  let messages!: HTMLDivElement
  onSettled(() => {
    messages.showPopover()
    return bindPersistentLayer(messages)
  })
  return (
    <>
      <Switch>
        <Match when={state() === 'signed-in'}>
          <SignedIn />
        </Match>
        <Match when={state() === 'setup' || state() === 'signed-out'}>
          <Welcome firstRun={state() === 'setup'} />
        </Match>
      </Switch>
      <div
        ref={(element) => (messages = element)}
        popover="manual"
        class="pointer-events-none fixed inset-0 m-0 size-auto max-h-none max-w-none overflow-visible border-0 bg-transparent p-0 *:pointer-events-auto"
      >
        <Toaster
          position="bottom-center"
          offset={{ bottom: '1.5rem' }}
          mobileOffset={{ bottom: '5rem' }}
          toastOptions={{
            unstyled: true,
            classNames: {
              toast:
                'flex w-(--width) max-w-[calc(100vw-2rem)] items-center gap-4 rounded-full bg-foreground px-5 py-3 text-sm text-background shadow-float',
              title: 'font-medium',
              actionButton:
                'ml-auto shrink-0 underline decoration-background/40 underline-offset-4 hover:decoration-background',
              icon: 'hidden',
            },
          }}
        />
      </div>
    </>
  )
}

function SignedIn() {
  onSettled(() => {
    const stopEvents = followEvents(bootstrap()?.events ?? 0)
    // What is current, upcoming or on today depends on the date.
    const stopTime = keepTime(() => void queryClient.invalidateQueries())
    return () => {
      stopEvents()
      stopTime()
      queryClient.clear()
    }
  })
  return (
    <>
      <a
        href="#content"
        class="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-primary focus:px-5 focus:py-2.5 focus:text-on-primary"
      >
        Skip to content
      </a>
      <Peek />
      <SearchWindow />
      <Navigation />
      <main id="content" tabindex="-1" class="outline-none">
        <Loading>
          <Outlet />
        </Loading>
      </main>
    </>
  )
}
