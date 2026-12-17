'use client'

import { useEffect } from 'react'
import { useTasks } from './tasks-provider'
import type { DashboardView } from './nav'

const NAMES: Record<DashboardView, string> = { today: 'Today', todos: 'To-dos', tasks: 'Tasks' }

/** Shows "(3) Today · Task Tracker" in the browser tab so due items are visible from other tabs. */
export function DocumentTitle({ view }: { view: DashboardView }) {
  const { counts } = useTasks()
  useEffect(() => {
    const prefix = counts.today > 0 ? `(${counts.today}) ` : ''
    document.title = `${prefix}${NAMES[view]} · Task Tracker`
  }, [counts.today, view])
  return null
}
