import type { Database } from './database.types'

/**
 * How list changes work, so several people can edit one list and a lost signal
 * loses nothing:
 *
 *   what you see = last copy from the server + your unsaved changes on top
 *
 * Every change says what should be true afterwards ("ticked", "text is X"), so
 * it can be applied again to a newer copy, or sent twice, with the same result.
 * The server has the final say (see supabase/migrations/008_lists_sync_sections.sql).
 */

export type ListItem = Database['public']['Tables']['list_items']['Row']

export type ListChange = { changeId: string; at: number } & (
  | { type: 'add'; listId: string; items: ListItem[] }
  | { type: 'check'; ids: string[]; checked: boolean }
  /** `item` is the item as it was when editing started. */
  | { type: 'text'; item: ListItem; text: string; copyId: string }
  | { type: 'delete'; id: string }
  | { type: 'restore'; item: ListItem }
  | { type: 'place'; ids: string[]; orders: number[] }
)

export const byPosition = (a: ListItem, b: ListItem) =>
  a.sort_order - b.sort_order || b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)

/** Two items with the same key count as the same thing. */
export const textKey = (text: string) => text.trim().toLowerCase()

export function applyChange(items: ListItem[], change: ListChange): ListItem[] {
  switch (change.type) {
    case 'add': {
      let next = items
      for (const item of change.items) {
        if (next.some((i) => i.id === item.id)) continue
        // Same rule as the server: adding something already on the list ticks it
        const same = item.is_heading
          ? undefined
          : next.find((i) => i.list_id === item.list_id && !i.is_heading && textKey(i.text) === textKey(item.text))
        next = same ? next.map((i) => (i === same ? { ...i, checked: true } : i)) : [...next, item]
      }
      return next
    }
    case 'check': {
      const ids = new Set(change.ids)
      return items.map((i) => (ids.has(i.id) && !i.is_heading ? { ...i, checked: change.checked } : i))
    }
    case 'text':
      return items.some((i) => i.id === change.item.id)
        ? items.map((i) => (i.id === change.item.id ? { ...i, text: change.text } : i))
        : [...items, { ...change.item, text: change.text }]
    case 'delete':
      return items.filter((i) => i.id !== change.id)
    case 'restore':
      return items.some((i) => i.id === change.item.id) ? items : [...items, change.item]
    case 'place': {
      const orders = new Map(change.ids.map((id, n) => [id, change.orders[n]]))
      return items.map((i) => (orders.has(i.id) ? { ...i, sort_order: orders.get(i.id)! } : i))
    }
  }
}

/** Points later changes at the item that was already on the list, after the server merged two. */
export function renameIds(change: ListChange, ids: Record<string, string>): ListChange {
  const to = (id: string) => ids[id] ?? id
  switch (change.type) {
    case 'check':
    case 'place':
      return { ...change, ids: change.ids.map(to) }
    case 'delete':
      return { ...change, id: to(change.id) }
    case 'text':
    case 'restore':
      return { ...change, item: { ...change.item, id: to(change.item.id) } }
    case 'add':
      return change
  }
}

/** `count` positions after `before` and ahead of `after`, or null when there is no room left between them. */
export function positionsBetween(before: number | undefined, after: number | undefined, count: number): number[] | null {
  if (before === undefined && after === undefined) return Array.from({ length: count }, (_, n) => n)
  if (before === undefined) return Array.from({ length: count }, (_, n) => after! - count + n)
  if (after === undefined) return Array.from({ length: count }, (_, n) => before + 1 + n)
  const step = (after - before) / (count + 1)
  const positions = Array.from({ length: count }, (_, n) => before + step * (n + 1))
  const all = [before, ...positions, after]
  return all.every((p, n) => n === 0 || p > all[n - 1]) ? positions : null
}

/**
 * New positions after dragging `ordered[from]` onto `ordered[to]`. Only the
 * moved items change, so two people can move different items at once. A section
 * title takes its items along and lands between sections, never inside one.
 */
export function planMove(ordered: ListItem[], from: number, to: number): { ids: string[]; orders: number[] } | null {
  const moved = ordered[from]
  const target = ordered[to]
  if (!moved || !target || from === to) return null

  const sectionEnd = (start: number) => {
    let end = start + 1
    while (end < ordered.length && !ordered[end].is_heading) end++
    return end
  }

  let block = [moved]
  let insertAt = to > from ? to + 1 : to
  if (moved.is_heading) {
    const end = sectionEnd(from)
    if (to > from && to < end) return null // dropped inside its own section
    block = ordered.slice(from, end)
    let start = to
    while (start >= 0 && !ordered[start].is_heading) start--
    if (start < 0) insertAt = sectionEnd(-1) // onto the items above all sections: go right below them
    else insertAt = to > from ? sectionEnd(start) : start
    if (insertAt === from) return null
  }

  const inBlock = new Set(block.map((i) => i.id))
  const before = ordered.slice(0, insertAt).filter((i) => !inBlock.has(i.id))
  const after = ordered.slice(insertAt).filter((i) => !inBlock.has(i.id))
  const positions = positionsBetween(before.at(-1)?.sort_order, after[0]?.sort_order, block.length)
  if (positions) return { ids: block.map((i) => i.id), orders: positions }
  // No room between the neighbours (rare): number the whole list again
  const all = [...before, ...block, ...after]
  return { ids: all.map((i) => i.id), orders: all.map((_, n) => n) }
}

/** Where new items go: the top of a section, or the top of the list. */
export function planAdd(ordered: ListItem[], sectionId: string | null, count: number): { orders: number[]; place?: { ids: string[]; orders: number[] } } {
  const at = sectionId === null ? -1 : ordered.findIndex((i) => i.id === sectionId)
  const positions = positionsBetween(ordered[at]?.sort_order, ordered[at + 1]?.sort_order, count)
  if (positions) return { orders: positions }
  const ids = ordered.map((i) => i.id)
  const orders = ordered.map((_, n) => (n <= at ? n : n + count))
  return { orders: Array.from({ length: count }, (_, n) => at + 1 + n), place: { ids, orders } }
}

/** Items already on the list that match what is being typed, best matches first. */
export function suggestItems(items: ListItem[], typed: string, limit = 6): ListItem[] {
  const query = textKey(typed)
  if (!query) return []
  const rank = (text: string) => {
    const key = textKey(text)
    if (key.startsWith(query)) return 0
    const at = key.indexOf(query)
    if (at === -1) return -1
    return /[\p{L}\p{N}]/u.test(key[at - 1]) ? 2 : 1 // start of a word before middle of one
  }
  return items
    .filter((i) => !i.is_heading)
    .map((item) => ({ item, rank: rank(item.text) }))
    .filter((m) => m.rank !== -1)
    .sort((a, b) => a.rank - b.rank || a.item.text.localeCompare(b.item.text))
    .slice(0, limit)
    .map((m) => m.item)
}

/** Section titles that have at least one of `items` below them, plus those items. */
export function withHeadings(ordered: ListItem[], keep: (item: ListItem) => boolean): ListItem[] {
  const out: ListItem[] = []
  let heading: ListItem | null = null
  for (const item of ordered) {
    if (item.is_heading) {
      heading = item
      if (keep(item)) {
        out.push(item)
        heading = null
      }
    } else if (keep(item)) {
      if (heading) out.push(heading)
      heading = null
      out.push(item)
    }
  }
  return out
}

/**
 * Items containing `typed`, in list order, under their section titles. A section
 * whose title matches is shown whole. `keepId` is always shown (the item being edited).
 */
export function searchItems(ordered: ListItem[], typed: string, keepId?: string): ListItem[] {
  const query = textKey(typed)
  if (!query) return ordered
  const matches = (item: ListItem) => textKey(item.text).includes(query)
  let inMatchingSection = false
  const shown = new Set<string>()
  for (const item of ordered) {
    if (item.is_heading) inMatchingSection = matches(item)
    if (inMatchingSection || matches(item) || item.id === keepId) shown.add(item.id)
  }
  return withHeadings(ordered, (i) => shown.has(i.id))
}
