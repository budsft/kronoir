import { createFileRoute } from '@tanstack/solid-router'
import { Views } from '~/features/settings/views'

export const Route = createFileRoute('/settings/views')({ component: Views })
