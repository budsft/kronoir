import { createFileRoute } from '@tanstack/solid-router'
import { Jobs } from '~/features/settings/jobs'

export const Route = createFileRoute('/settings/jobs')({ component: Jobs })
