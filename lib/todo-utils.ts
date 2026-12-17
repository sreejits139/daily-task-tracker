import { addDays, addHours, nextMonday, isToday, startOfDay } from 'date-fns'
import type { Database } from './database.types'

type Task = Database['public']['Tables']['tasks']['Row']

/** Rows from before migration 004 have no `kind`; treat them as project tasks. */
export const isTodo = (t: Pick<Task, 'kind'>) => t.kind === 'todo'
export const isDone = (t: Pick<Task, 'status'>) => t.status === 'complete'

const at = (d: Date, h: number, m = 0) => {
  const x = new Date(d)
  x.setHours(h, m, 0, 0)
  return x
}

// ---------------------------------------------------------------------------
// Snooze: just moves the due date forward.
// ---------------------------------------------------------------------------

export interface SnoozeOption {
  key: string
  label: string
  get: () => Date
}

export const SNOOZE_OPTIONS: SnoozeOption[] = [
  { key: '1h', label: 'In 1 hour', get: () => addHours(new Date(), 1) },
  { key: '3h', label: 'In 3 hours', get: () => addHours(new Date(), 3) },
  { key: 'tomorrow', label: 'Tomorrow 9:00 AM', get: () => at(addDays(new Date(), 1), 9) },
  { key: 'monday', label: 'Next Monday 9:00 AM', get: () => at(nextMonday(new Date()), 9) },
]

// ---------------------------------------------------------------------------
// Quick-add "when" presets
// ---------------------------------------------------------------------------

export type WhenKey = 'none' | '1h' | 'today' | 'tomorrow' | '3days' | 'nextweek' | 'custom'

export const WHEN_LABELS: Record<WhenKey, string> = {
  none: 'No date',
  '1h': 'In 1 hour',
  today: 'Today 5:00 PM',
  tomorrow: 'Tomorrow 9:00 AM',
  '3days': 'In 3 days',
  nextweek: 'Next Monday',
  custom: 'Pick date & time…',
}

/** "Today 5pm" is hidden once it has passed. */
export function availableWhenKeys(now = new Date()): WhenKey[] {
  const keys: WhenKey[] = ['none', '1h']
  if (now < at(now, 17)) keys.push('today')
  keys.push('tomorrow', '3days', 'nextweek', 'custom')
  return keys
}

export function resolveWhen(key: WhenKey, custom?: string): string | null {
  const now = new Date()
  switch (key) {
    case 'none':
      return null
    case '1h':
      return addHours(now, 1).toISOString()
    case 'today':
      return at(now, 17).toISOString()
    case 'tomorrow':
      return at(addDays(now, 1), 9).toISOString()
    case '3days':
      return at(addDays(now, 3), 9).toISOString()
    case 'nextweek':
      return at(nextMonday(now), 9).toISOString()
    case 'custom': {
      if (!custom) return null
      const d = new Date(custom)
      return isNaN(d.getTime()) ? null : d.toISOString()
    }
  }
}

// ---------------------------------------------------------------------------
// Grouping helpers
// ---------------------------------------------------------------------------

export type DueBucket = 'overdue' | 'today' | 'upcoming' | 'none'

export function dueBucket(t: Pick<Task, 'due_date'>, now = new Date()): DueBucket {
  if (!t.due_date) return 'none'
  const d = new Date(t.due_date)
  if (d < now) return 'overdue'
  if (isToday(d)) return 'today'
  return 'upcoming'
}

export const isOverdue = (t: Pick<Task, 'due_date' | 'status'>, now = new Date()) =>
  !!t.due_date && t.status !== 'complete' && new Date(t.due_date) < now

export const isDueTodayOrOverdue = (t: Pick<Task, 'due_date' | 'status'>, now = new Date()) => {
  if (!t.due_date || t.status === 'complete') return false
  const d = new Date(t.due_date)
  return d < now || isToday(d)
}

export const completedToday = (t: Pick<Task, 'status' | 'completed_at'>) =>
  t.status === 'complete' && !!t.completed_at && new Date(t.completed_at) >= startOfDay(new Date())

/** Soonest due first; undated items last, newest first among themselves. */
export function byDueThenCreated(a: Task, b: Task) {
  const da = a.due_date ? new Date(a.due_date).getTime() : Infinity
  const db = b.due_date ? new Date(b.due_date).getTime() : Infinity
  if (da !== db) return da - db
  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
}

// ---------------------------------------------------------------------------
// Manual order ("My order")
// ---------------------------------------------------------------------------

const ORDER_GAP = 1024

/** Not-yet-arranged items (sort_order null) first, newest first; then by position. */
export function byManualOrder(a: Task, b: Task) {
  const oa = a.sort_order ?? null
  const ob = b.sort_order ?? null
  if (oa === null && ob === null) return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  if (oa === null) return -1
  if (ob === null) return 1
  return oa - ob
}

/**
 * Works out which positions to save after an item is moved within `list`.
 * Usually only the moved item changes (it takes a value between its new
 * neighbours). If any item has no position yet, or the gap is too small, the
 * whole list is renumbered once.
 */
export function computeReorder(
  list: Pick<Task, 'id' | 'sort_order'>[],
  fromIndex: number,
  toIndex: number
): { id: string; sort_order: number }[] {
  if (fromIndex === toIndex) return []
  const next = [...list]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)

  const others = next.filter((t) => t.id !== moved.id)
  const needsRenumber = others.some((t) => t.sort_order === null || t.sort_order === undefined)

  if (!needsRenumber) {
    const prev = next[toIndex - 1]?.sort_order
    const after = next[toIndex + 1]?.sort_order
    let value: number | null = null
    if (prev == null && after != null) value = after - ORDER_GAP
    else if (after == null && prev != null) value = prev + ORDER_GAP
    else if (prev != null && after != null && after - prev > 1e-6) value = (prev + after) / 2
    if (value !== null) return [{ id: moved.id, sort_order: value }]
  }

  return next
    .map((t, i) => ({ id: t.id, sort_order: (i + 1) * ORDER_GAP, old: t.sort_order }))
    .filter((t) => t.old !== t.sort_order)
    .map(({ id, sort_order }) => ({ id, sort_order }))
}
