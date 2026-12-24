import { createFileRoute } from '@tanstack/solid-router'
import { Account } from '~/features/settings/account'

export const Route = createFileRoute('/settings/account')({ component: Account })
