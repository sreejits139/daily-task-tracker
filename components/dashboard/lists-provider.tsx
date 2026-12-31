'use client'

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { Database } from '@/lib/database.types'

export type List = Database['public']['Tables']['lists']['Row']
export type ListItem = Database['public']['Tables']['list_items']['Row']
export type ListMember = Database['public']['Tables']['list_members']['Row']

export interface ListNotice {
  text: string
  undo?: () => void
}

interface ListsContextValue {
  userId: string
  lists: List[]
  loading: boolean
  error: string | null
  itemsFor: (listId: string) => ListItem[]
  /** Ticked (still needed) items in a list. */
  tickedCount: (listId: string) => number
  /** People a list is shared with. Only filled in for lists you own. */
  membersFor: (listId: string) => ListMember[]
  refresh: () => Promise<void>
  createList: (name: string) => Promise<{ id: string } | { error: string }>
  renameList: (list: List, name: string) => Promise<string | null>
  deleteList: (list: List) => Promise<boolean>
  removeMember: (listId: string, memberId: string) => Promise<boolean>
  addItems: (listId: string, texts: string[]) => Promise<boolean>
  updateItem: (item: ListItem, changes: Partial<Pick<ListItem, 'text' | 'checked'>>) => Promise<boolean>
  deleteItem: (item: ListItem) => Promise<boolean>
  untickAll: (listId: string) => Promise<boolean>
  moveItem: (listId: string, from: number, to: number) => Promise<boolean>
  notice: ListNotice | null
  showNotice: (notice: ListNotice | null) => void
}

const ListsContext = createContext<ListsContextValue | null>(null)

export function useLists() {
  const ctx = useContext(ListsContext)
  if (!ctx) throw new Error('useLists must be used inside <ListsProvider>')
  return ctx
}

const PAGE = 1000 // Supabase returns at most 1000 rows per request
const MAX_ITEM_LENGTH = 500
const MIGRATION_HINT =
  'Lists need a one-time database update: run supabase/migrations/007_add_lists.sql in the Supabase SQL Editor.'

export function friendlyListError(message: string) {
  if (/PGRST20[25]|42P01|could not find the (table|function)|relation .* does not exist/i.test(message)) return MIGRATION_HINT
  if (/fetch|network|load failed/i.test(message)) return 'No connection. Check your signal and try again.'
  return message
}

const byPosition = (a: ListItem, b: ListItem) =>
  a.sort_order - b.sort_order || b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)

const sameText = (text: string) => text.trim().toLowerCase()

/** crypto.randomUUID only exists on https/localhost; this also works when testing over local Wi-Fi. */
function newId() {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export function ListsProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const supabase = useMemo(() => createClient(), [])
  const channelId = useId()
  const [lists, setLists] = useState<List[]>([])
  const [items, setItems] = useState<ListItem[]>([])
  const [members, setMembers] = useState<ListMember[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, showNotice] = useState<ListNotice | null>(null)

  // Latest items, updated together with state so quick taps never work from old data
  const itemsRef = useRef<ListItem[]>([])
  const changeItems = useCallback((fn: (prev: ListItem[]) => ListItem[]) => {
    itemsRef.current = fn(itemsRef.current)
    setItems(itemsRef.current)
  }, [])

  // ---- loading ----
  // While a save is in flight (or if one started mid-load) the loaded copy may be
  // older than the screen, so it is dropped and loaded again once saves finish.
  const pendingSaves = useRef(0)
  const saveVersion = useRef(0)
  const loadId = useRef(0)
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const refreshRef = useRef<() => Promise<void>>(async () => {})

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current)
    refreshTimer.current = setTimeout(() => void refreshRef.current(), 300)
  }, [])

  const refresh = useCallback(async () => {
    if (pendingSaves.current > 0) return // the save schedules a refresh when it finishes
    const version = saveVersion.current
    const thisLoad = ++loadId.current

    const loadItems = async () => {
      const all: ListItem[] = []
      for (let from = 0; ; from += PAGE) {
        const { data, error: qError } = await supabase.from('list_items').select('*').order('id').range(from, from + PAGE - 1)
        if (qError) return { data: null, error: qError }
        all.push(...((data ?? []) as ListItem[]))
        if (!data || data.length < PAGE) return { data: all, error: null }
      }
    }
    const [listsRes, itemsRes, membersRes] = await Promise.all([
      supabase.from('lists').select('*').order('name'),
      loadItems(),
      supabase.from('list_members').select('*').order('email'),
    ])

    if (thisLoad !== loadId.current) return // a newer load is on its way
    if (version !== saveVersion.current) {
      if (pendingSaves.current === 0) scheduleRefresh()
      return
    }
    const failed = listsRes.error ?? itemsRes.error ?? membersRes.error
    if (failed) {
      setError(friendlyListError(`${failed.code ?? ''} ${failed.message}`))
    } else {
      setError(null)
      setLists((listsRes.data ?? []) as List[])
      changeItems(() => itemsRes.data ?? [])
      setMembers((membersRes.data ?? []) as ListMember[])
    }
    setLoading(false)
  }, [supabase, changeItems, scheduleRefresh])

  useEffect(() => {
    refreshRef.current = refresh
  }, [refresh])

  useEffect(() => {
    // Async load: state is only set after the network round-trip
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
    // No user filter: Row Level Security only sends rows this person can see.
    // Deletes only carry an id, so any delete just triggers a reload.
    const channel = supabase
      .channel(`lists-provider-${channelId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lists' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'list_items' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'list_members' }, scheduleRefresh)
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
      if (refreshTimer.current) clearTimeout(refreshTimer.current)
    }
  }, [supabase, channelId, refresh, scheduleRefresh])

  // Reload when the app comes back to the front or the signal returns
  useEffect(() => {
    const onBack = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onBack)
    window.addEventListener('online', onBack)
    return () => {
      document.removeEventListener('visibilitychange', onBack)
      window.removeEventListener('online', onBack)
    }
  }, [refresh])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => showNotice(null), 6000)
    return () => clearTimeout(t)
  }, [notice])

  // ---- changes: shown immediately, undone if the save fails ----

  const save = useCallback(
    async (request: () => PromiseLike<{ error: { message: string; code?: string } | null }>, rollback?: () => void) => {
      pendingSaves.current++
      saveVersion.current++
      let message: string | null = null
      try {
        const { error: sError } = await request()
        if (sError) message = `${sError.code ?? ''} ${sError.message}`.trim()
      } catch (e) {
        message = e instanceof Error ? e.message : 'Something went wrong'
      }
      pendingSaves.current--
      saveVersion.current++
      if (message !== null) {
        rollback?.()
        showNotice({ text: `Not saved: ${friendlyListError(message)}` })
      }
      if (pendingSaves.current === 0) scheduleRefresh()
      return message === null
    },
    [scheduleRefresh]
  )

  const createList = useCallback(
    async (name: string) => {
      const id = newId()
      const { data, error: cError } = await supabase.from('lists').insert({ id, name: name.trim() }).select().single()
      if (cError) return { error: friendlyListError(`${cError.code} ${cError.message}`) }
      // Show it before opening it; a load that started earlier must not drop it again
      saveVersion.current++
      const created = data as List
      setLists((prev) => [...prev.filter((l) => l.id !== id), created].sort((a, b) => a.name.localeCompare(b.name)))
      scheduleRefresh()
      return { id }
    },
    [supabase, scheduleRefresh]
  )

  const renameList = useCallback(
    async (list: List, name: string) => {
      const { error: rError } = await supabase.from('lists').update({ name: name.trim() }).eq('id', list.id)
      if (rError) return friendlyListError(`${rError.code} ${rError.message}`)
      setLists((prev) => prev.map((l) => (l.id === list.id ? { ...l, name: name.trim() } : l)))
      scheduleRefresh()
      return null
    },
    [supabase, scheduleRefresh]
  )

  const deleteList = useCallback(
    async (list: List) => {
      const ok = await save(() => supabase.from('lists').delete().eq('id', list.id))
      if (ok) setLists((prev) => prev.filter((l) => l.id !== list.id))
      return ok
    },
    [supabase, save]
  )

  const removeMember = useCallback(
    async (listId: string, memberId: string) => {
      const ok = await save(() => supabase.from('list_members').delete().eq('list_id', listId).eq('user_id', memberId))
      if (ok) {
        setMembers((prev) => prev.filter((m) => !(m.list_id === listId && m.user_id === memberId)))
        if (memberId === userId) setLists((prev) => prev.filter((l) => l.id !== listId))
      }
      return ok
    },
    [supabase, save, userId]
  )

  const setChecked = useCallback(
    async (ids: string[], checked: boolean) => {
      const idSet = new Set(ids)
      const flip = (value: boolean) =>
        changeItems((prev) => prev.map((i) => (idSet.has(i.id) ? { ...i, checked: value } : i)))
      flip(checked)
      return save(async () => {
        // In chunks: the ids travel in the request URL
        for (let n = 0; n < ids.length; n += 100) {
          const res = await supabase.from('list_items').update({ checked }).in('id', ids.slice(n, n + 100))
          if (res.error) return res
        }
        return { error: null }
      }, () => flip(!checked))
    },
    [supabase, save, changeItems]
  )

  const addItems = useCallback(
    async (listId: string, texts: string[]) => {
      const current = itemsRef.current.filter((i) => i.list_id === listId)
      const known = new Map(current.map((i) => [sameText(i.text), i]))
      const fresh: string[] = []
      const existing: ListItem[] = []
      const seen = new Set<string>()
      for (const raw of texts) {
        const text = raw.trim().slice(0, MAX_ITEM_LENGTH)
        const key = sameText(text)
        if (!key || seen.has(key)) continue
        seen.add(key)
        const match = known.get(key)
        if (match) existing.push(match)
        else fresh.push(text)
      }

      const jobs: Promise<boolean>[] = []
      if (fresh.length > 0) {
        // New items go to the top, keeping the order they were typed or pasted in
        const top = current.length ? Math.min(...current.map((i) => i.sort_order)) : 0
        const rows = fresh.map((text, n) => ({
          id: newId(),
          list_id: listId,
          text,
          checked: true,
          sort_order: top - fresh.length + n,
        }))
        const ids = new Set(rows.map((r) => r.id))
        const created_at = new Date().toISOString()
        changeItems((prev) => [...prev, ...rows.map((r) => ({ ...r, created_at }))])
        jobs.push(
          save(
            () => supabase.from('list_items').insert(rows),
            () => changeItems((prev) => prev.filter((i) => !ids.has(i.id)))
          )
        )
      }
      const toTick = existing.filter((i) => !i.checked).map((i) => i.id)
      if (toTick.length > 0) jobs.push(setChecked(toTick, true))

      if (existing.length === 1 && fresh.length === 0) {
        showNotice({ text: `"${existing[0].text}" was already on the list${toTick.length ? ', so it is now ticked' : ' and ticked'}.` })
      } else if (fresh.length + existing.length > 1) {
        const already = existing.length ? `, ${existing.length} already on the list` : ''
        showNotice({ text: `Added ${fresh.length} item${fresh.length === 1 ? '' : 's'}${already}.` })
      }
      return (await Promise.all(jobs)).every(Boolean)
    },
    [supabase, save, changeItems, setChecked]
  )

  const updateItem = useCallback(
    async (item: ListItem, changes: Partial<Pick<ListItem, 'text' | 'checked'>>) => {
      const before = itemsRef.current.find((i) => i.id === item.id)
      if (!before) return false
      const undo: Partial<ListItem> = {}
      if ('text' in changes) undo.text = before.text
      if ('checked' in changes) undo.checked = before.checked
      const patch = (values: Partial<ListItem>) =>
        changeItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, ...values } : i)))
      patch(changes)
      return save(() => supabase.from('list_items').update(changes).eq('id', item.id), () => patch(undo))
    },
    [supabase, save, changeItems]
  )

  const deleteItem = useCallback(
    async (item: ListItem) => {
      const restoreLocal = () => changeItems((prev) => (prev.some((i) => i.id === item.id) ? prev : [...prev, item]))
      const removeLocal = () => changeItems((prev) => prev.filter((i) => i.id !== item.id))
      removeLocal()
      const deleting = save(() => supabase.from('list_items').delete().eq('id', item.id), restoreLocal)
      showNotice({
        text: `Deleted "${item.text}".`,
        undo: async () => {
          showNotice(null)
          if (!(await deleting)) return // delete failed, so it is already back
          restoreLocal()
          const { id, list_id, text, checked, sort_order } = item
          await save(() => supabase.from('list_items').insert({ id, list_id, text, checked, sort_order }), removeLocal)
        },
      })
      return deleting
    },
    [supabase, save, changeItems]
  )

  const untickAll = useCallback(
    async (listId: string) => {
      const ids = itemsRef.current.filter((i) => i.list_id === listId && i.checked).map((i) => i.id)
      if (ids.length === 0) return true
      const saving = setChecked(ids, false)
      showNotice({
        text: `Unticked ${ids.length} item${ids.length === 1 ? '' : 's'}.`,
        undo: async () => {
          showNotice(null)
          if (await saving) await setChecked(ids, true)
        },
      })
      return saving
    },
    [setChecked]
  )

  const moveItem = useCallback(
    async (listId: string, from: number, to: number) => {
      const ordered = itemsRef.current.filter((i) => i.list_id === listId).sort(byPosition)
      const [moved] = ordered.splice(from, 1)
      if (!moved) return false
      ordered.splice(to, 0, moved)
      const next = new Map<string, number>()
      const previous = new Map<string, number>()
      ordered.forEach((i, n) => {
        if (i.sort_order === n) return
        next.set(i.id, n)
        previous.set(i.id, i.sort_order)
      })
      const place = (positions: Map<string, number>) =>
        changeItems((prev) => prev.map((i) => (positions.has(i.id) ? { ...i, sort_order: positions.get(i.id)! } : i)))
      place(next)
      return save(
        () => supabase.rpc('set_list_item_orders', { p_ids: [...next.keys()], p_orders: [...next.values()] }),
        () => place(previous)
      )
    },
    [supabase, save, changeItems]
  )

  // ---- lookups ----

  const itemsByList = useMemo(() => {
    const map = new Map<string, ListItem[]>()
    for (const i of items) {
      const group = map.get(i.list_id)
      if (group) group.push(i)
      else map.set(i.list_id, [i])
    }
    map.forEach((group) => group.sort(byPosition))
    return map
  }, [items])

  const value: ListsContextValue = {
    userId,
    lists,
    loading,
    error,
    itemsFor: (id) => itemsByList.get(id) ?? [],
    tickedCount: (id) => (itemsByList.get(id) ?? []).filter((i) => i.checked).length,
    membersFor: (id) => members.filter((m) => m.list_id === id),
    refresh,
    createList,
    renameList,
    deleteList,
    removeMember,
    addItems,
    updateItem,
    deleteItem,
    untickAll,
    moveItem,
    notice,
    showNotice,
  }

  return <ListsContext.Provider value={value}>{children}</ListsContext.Provider>
}
