import type { Schedule, Weekday } from '~/api/types'

export const weekdays: readonly Weekday[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export const intervals = [30, 60, 120, 180, 360, 720, 1440] as const

/** "30 minutes", "hour", "6 hours", as it follows "every". */
export function interval(minutes: number) {
  if (minutes % 60 !== 0) return `${minutes} minutes`
  const hours = minutes / 60
  return hours === 1 ? 'hour' : `${hours} hours`
}

/** "Every 6 hours", "Every day at 05:00", "Every Sunday at 04:30". */
export function describeSchedule(schedule: Schedule) {
  switch (schedule.kind) {
    case 'interval':
      return `Every ${interval(schedule.minutes)}`
    case 'daily':
      return `Every day at ${schedule.at}`
    case 'weekly':
      return `Every ${capital(schedule.day)} at ${schedule.at}`
  }
}

/** The closest schedule of another kind, so switching keeps the time. */
export function toKind(schedule: Schedule, kind: Schedule['kind']): Schedule {
  const at = schedule.kind === 'interval' ? '04:00' : schedule.at
  switch (kind) {
    case 'interval':
      return schedule.kind === 'interval' ? schedule : { kind, minutes: 360 }
    case 'daily':
      return { kind, at }
    case 'weekly':
      return { kind, day: schedule.kind === 'weekly' ? schedule.day : 'sunday', at }
  }
}

/** How far away an instant is: "in 5 minutes", "in 3 hours", "in 2 days". */
export function until(instant: number, now: number) {
  const minutes = Math.round((instant - now) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`
  const days = Math.round(hours / 24)
  return `in ${days} ${days === 1 ? 'day' : 'days'}`
}

/** How long something took: "under a second", "12 s", "3 min 5 s". */
export function duration(milliseconds: number) {
  const seconds = Math.round(milliseconds / 1000)
  if (seconds < 1) return 'under a second'
  if (seconds < 60) return `${seconds} s`
  const rest = seconds % 60
  return `${Math.floor(seconds / 60)} min${rest ? ` ${rest} s` : ''}`
}
