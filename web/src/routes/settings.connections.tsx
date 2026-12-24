import { createFileRoute } from '@tanstack/solid-router'
import { Connections } from '~/features/settings/connections'

export const Route = createFileRoute('/settings/connections')({ component: Connections })
