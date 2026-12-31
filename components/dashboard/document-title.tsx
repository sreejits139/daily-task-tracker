'use client'

import { useEffect } from 'react'
import { useTasks } from './tasks-provider'
import { useLists } from './lists-provider'
import type { DashboardView } from './nav'

const NAMES: Record<DashboardView, string> = { today: 'Today', todos: 'To-dos', tasks: 'Tasks', lists: 'Lists' }

/** Shows "(3) Today · Task Tracker" in the browser tab so due items are visible from other tabs. */
export function DocumentTitle({ view, listId }: { view: DashboardView; listId: string | null }) {
  const { counts } = useTasks()
  const { lists } = useLists()
  const name = lists.find((l) => l.id === listId)?.name ?? NAMES[view]
  useEffect(() => {
    const prefix = counts.today > 0 ? `(${counts.today}) ` : ''
    document.title = `${prefix}${name} · Task Tracker`
  }, [counts.today, name])
  return null
}
