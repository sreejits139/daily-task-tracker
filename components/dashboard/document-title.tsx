'use client'

import { useEffect } from 'react'
import { useTasks } from './tasks-provider'
import { useLists } from './lists-provider'
import { useOpenListId } from './use-open-list'
import type { DashboardView } from './nav'

const NAMES: Record<DashboardView, string> = { today: 'Today', todos: 'To-dos', tasks: 'Tasks', lists: 'Lists' }

/** Shows "(3) Today · Task Tracker" in the browser tab so due items are visible from other tabs. */
export function DocumentTitle({ view }: { view: DashboardView }) {
  const { counts } = useTasks()
  const { lists } = useLists()
  const listId = useOpenListId()
  const name = (view === 'lists' ? lists.find((l) => l.id === listId)?.name : undefined) ?? NAMES[view]
  useEffect(() => {
    const prefix = counts.today > 0 ? `(${counts.today}) ` : ''
    document.title = `${prefix}${name} · Task Tracker`
  }, [counts.today, name])
  return null
}
