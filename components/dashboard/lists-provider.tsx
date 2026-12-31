'use client'

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { usePreference } from './preferences-provider'
import type { Database } from '@/lib/database.types'
import { applyChange, byPosition, planAdd, planMove, textKey, type ListChange, type ListItem } from '@/lib/list-changes'
import { ListOutbox, type SendResult } from '@/lib/list-outbox'

export type List = Database['public']['Tables']['lists']['Row']
export type ListMember = Database['public']['Tables']['list_members']['Row']
export type { ListItem }

export interface ListNotice {
  text: string
  undo?: () => void
}

interface ListsContextValue {
  userId: string
  /** In this person's own order; lists they haven't arranged come last, by name. */
  lists: List[]
  moveList: (from: number, to: number) => void
  loading: boolean
  error: string | null
  /** Items and section titles, in order. */
  itemsFor: (listId: string) => ListItem[]
  /** Items without the section titles. */
  itemCount: (listId: string) => number
  /** Ticked (still needed) items in a list. */
  tickedCount: (listId: string) => number
  /** People a list is shared with. Only filled in for lists you own. */
  membersFor: (listId: string) => ListMember[]
  /** Changes waiting for a connection; 0 while saving works normally. */
  waitingCount: number
  refresh: () => Promise<void>
  createList: (name: string) => Promise<{ id: string } | { error: string }>
  renameList: (list: List, name: string) => Promise<string | null>
  deleteList: (list: List) => Promise<boolean>
  restoreList: (listId: string) => Promise<string | null>
  removeMember: (listId: string, memberId: string) => Promise<boolean>
  /** Returns the id of the first item added or already there. */
  addItems: (listId: string, texts: string[], sectionId?: string | null) => string | null
  /** Returns the id of the new (or existing) section. */
  addSection: (listId: string, name: string) => string
  setItemsChecked: (ids: string[], checked: boolean) => void
  /** `item` as it was when editing started, so a change by someone else is noticed. */
  editItem: (item: ListItem, text: string) => void
  deleteItem: (item: ListItem) => void
  restoreItem: (item: ListItem) => void
  untickAll: (listId: string) => void
  moveItem: (listId: string, itemId: string, ontoId: string) => void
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
const TIMEOUT_MS = 15000 // a weak signal can leave a request hanging for minutes
const migrationHint = (file: string) =>
  `Lists need a one-time database update: run supabase/migrations/${file} in the Supabase SQL Editor.`

export function friendlyListError(message: string) {
  if (/PGRST202|could not find the function|deleted_list/i.test(message)) return migrationHint('008_lists_sync_sections.sql')
  if (/PGRST205|42P01|could not find the table|relation .* does not exist/i.test(message)) return migrationHint('007_add_lists.sql')
  if (/list_no_access|row-level security/i.test(message)) return 'This list was deleted or is no longer shared with you.'
  if (/fetch|network|load failed|abort/i.test(message)) return 'No connection. Check your signal and try again.'
  return message
}

interface RequestError {
  message: string
  code?: string
}

const errorText = (e: RequestError) => `${e.code ?? ''} ${e.message}`.trim()

/** crypto.randomUUID only exists on https/localhost; this also works when testing over local Wi-Fi. */
function newId() {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Runs a request that gives up after TIMEOUT_MS. */
async function withTimeout<T>(run: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error('Network timeout'))
    }, TIMEOUT_MS)
  })
  try {
    return await Promise.race([run(controller.signal), timeout])
  } finally {
    clearTimeout(timer)
  }
}

export function ListsProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const supabase = useMemo(() => createClient(), [])
  const channelId = useId()
  const [lists, setLists] = useState<List[]>([])
  const [items, setItems] = useState<ListItem[]>([])
  const [members, setMembers] = useState<ListMember[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [waitingCount, setWaitingCount] = useState(0)
  const [notice, setNotice] = useState<ListNotice | null>(null)

  // Deletes the visible notice can undo; quick deletes in a row share one Undo
  const undoable = useRef<ListItem[]>([])
  const showNotice = useCallback((next: ListNotice | null) => {
    undoable.current = []
    setNotice(next)
  }, [])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => showNotice(null), 6000)
    return () => clearTimeout(t)
  }, [notice, showNotice])

  // ---- items: last server copy + unsaved changes (see lib/list-changes.ts) ----

  const serverItems = useRef<ListItem[]>([])
  const itemsRef = useRef<ListItem[]>([]) // what is on screen, for quick taps in a row
  const outboxRef = useRef<ListOutbox | null>(null)
  // Goes up when something is saved: a copy requested before that may be older
  const saveVersion = useRef(0)

  const showItems = useCallback(() => {
    const changes = outboxRef.current?.changes ?? []
    itemsRef.current = changes.reduce(applyChange, serverItems.current)
    setItems(itemsRef.current)
    setWaitingCount(outboxRef.current?.waiting ? changes.length : 0)
  }, [])

  // ---- loading ----

  const loadId = useRef(0)
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const refreshRef = useRef<() => Promise<void>>(async () => {})

  const scheduleRefresh = useCallback((delay: number = 300) => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current)
    refreshTimer.current = setTimeout(() => void refreshRef.current(), delay)
  }, [])

  const refresh = useCallback(async () => {
    const version = saveVersion.current
    const thisLoad = ++loadId.current

    const loadItems = async (signal: AbortSignal) => {
      const all: ListItem[] = []
      for (let from = 0; ; from += PAGE) {
        const { data, error: qError } = await supabase
          .from('list_items')
          .select('*')
          .order('id')
          .range(from, from + PAGE - 1)
          .abortSignal(signal)
        if (qError) return { data: null, error: qError }
        all.push(...((data ?? []) as ListItem[]))
        if (!data || data.length < PAGE) return { data: all, error: null }
      }
    }

    let failed: RequestError | null = null
    try {
      const [listsRes, itemsRes, membersRes] = await withTimeout((signal) =>
        Promise.all([
          supabase.from('lists').select('*').order('name').abortSignal(signal),
          loadItems(signal),
          supabase.from('list_members').select('*').order('email').abortSignal(signal),
        ])
      )
      if (thisLoad !== loadId.current) return // a newer load is on its way
      if (version !== saveVersion.current) return scheduleRefresh()
      failed = listsRes.error ?? itemsRes.error ?? membersRes.error
      if (!failed) {
        setLists((listsRes.data ?? []) as List[])
        setMembers((membersRes.data ?? []) as ListMember[])
        serverItems.current = itemsRes.data ?? []
        showItems()
      }
    } catch (e) {
      if (thisLoad !== loadId.current) return
      failed = { message: e instanceof Error ? e.message : 'Network error' }
    }
    setError(failed ? friendlyListError(errorText(failed)) : null)
    setLoading(false)
    if (failed) scheduleRefresh(5000)
  }, [supabase, showItems, scheduleRefresh])

  useEffect(() => {
    refreshRef.current = refresh
  }, [refresh])

  // ---- saving item changes ----

  useEffect(() => {
    const request = (change: ListChange, signal: AbortSignal) => {
      const p_age_ms = Math.max(0, Date.now() - change.at)
      const call = (name: string, args: Record<string, unknown>) => supabase.rpc(name, args).abortSignal(signal)
      switch (change.type) {
        case 'add':
          return call('add_list_items', {
            p_list_id: change.listId,
            p_items: change.items.map(({ id, text, checked, is_heading, sort_order }) => ({ id, text, checked, is_heading, sort_order })),
            p_age_ms,
          })
        case 'check':
          return call('set_list_items_checked', { p_ids: change.ids, p_checked: change.checked, p_age_ms })
        case 'text':
          return call('edit_list_item', {
            p_id: change.item.id,
            p_text: change.text,
            p_base: change.item.text,
            p_copy_id: change.copyId,
            p_age_ms,
          })
        case 'delete':
          return call('delete_list_item', { p_id: change.id, p_age_ms })
        case 'restore':
          return call('restore_list_item', { p_id: change.item.id, p_age_ms })
        case 'place':
          return call('set_list_item_orders', { p_ids: change.ids, p_orders: change.orders })
      }
    }

    const send = async (change: ListChange): Promise<SendResult> => {
      try {
        const res = await withTimeout(async (signal) => {
          // Without a session the request would count as "not allowed" and be dropped
          const { data } = await supabase.auth.getSession()
          return data.session ? request(change, signal) : null
        })
        if (!res) return { status: 'retry' }
        if (!res.error) {
          if (change.type === 'add') return { status: 'saved', applied: true, renamed: res.data ?? {} }
          if (change.type === 'text') {
            if (res.data === 'kept_both') {
              showNotice({ text: `Someone else also changed "${change.item.text}", so both versions were kept.` })
            } else if (res.data === 'restored') {
              showNotice({ text: `"${change.text}" had been deleted by someone else, so it was put back.` })
            } else if (res.data === 'gone') {
              showNotice({ text: `"${change.text}" wasn't saved: the item is no longer there.` })
            }
            return { status: 'saved', applied: res.data === 'saved' || res.data === 'restored' }
          }
          if (change.type === 'delete' && res.data === 'kept') {
            showNotice({ text: 'An item you deleted was changed by someone else afterwards, so it was kept.' })
            return { status: 'saved', applied: false }
          }
          if (change.type === 'restore') return { status: 'saved', applied: res.data === 'restored' }
          return { status: 'saved', applied: true }
        }
        const { status } = res
        const code = res.error.code ?? ''
        if (!status || status === 401 || status === 408 || status === 429) return { status: 'retry' }
        if (status >= 500) return { status: 'retry', serverError: /^[0-9A-Z]{5}$/.test(code) }
        showNotice({ text: `Not saved: ${friendlyListError(errorText(res.error))}` })
        return { status: 'rejected' }
      } catch {
        return { status: 'retry' }
      }
    }

    const outbox = new ListOutbox({
      userId,
      send,
      onUpdate: showItems,
      onSettled: (change, result) => {
        saveVersion.current++
        if (result.status === 'saved' && result.applied) serverItems.current = applyChange(serverItems.current, change)
        scheduleRefresh()
      },
    })
    outboxRef.current = outbox
    outbox.start()
    return () => outbox.stop()
  }, [supabase, userId, showItems, showNotice, scheduleRefresh])

  useEffect(() => {
    // Async load: state is only set after the network round-trip
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
    // No user filter: Row Level Security only sends rows this person can see.
    // Deletes only carry an id, so any delete just triggers a reload.
    const onEvent = () => scheduleRefresh()
    const channel = supabase
      .channel(`lists-provider-${channelId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lists' }, onEvent)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'list_items' }, onEvent)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'list_members' }, onEvent)
      .subscribe((status) => {
        // Also after a reconnect: changes made meanwhile were not announced
        if (status === 'SUBSCRIBED') scheduleRefresh()
      })
    return () => {
      supabase.removeChannel(channel)
      if (refreshTimer.current) clearTimeout(refreshTimer.current)
    }
  }, [supabase, channelId, refresh, scheduleRefresh])

  // Save and reload when the app comes back to the front or the signal returns
  useEffect(() => {
    const onBack = () => {
      if (document.visibilityState !== 'visible') return
      void outboxRef.current?.retryNow()
      void refresh()
    }
    document.addEventListener('visibilitychange', onBack)
    window.addEventListener('online', onBack)
    return () => {
      document.removeEventListener('visibilitychange', onBack)
      window.removeEventListener('online', onBack)
    }
  }, [refresh])

  // ---- lists and sharing: need a connection, shown once saved ----

  const saveNow = useCallback(
    async (request: (signal: AbortSignal) => PromiseLike<{ error: RequestError | null }>): Promise<string | null> => {
      let message: string | null = null
      try {
        const { error: sError } = await withTimeout(request)
        if (sError) message = friendlyListError(errorText(sError))
      } catch (e) {
        message = friendlyListError(e instanceof Error ? e.message : 'Something went wrong')
      }
      saveVersion.current++ // a load that started earlier must not undo this on screen
      scheduleRefresh()
      return message
    },
    [scheduleRefresh]
  )

  const createList = useCallback(
    async (name: string) => {
      const id = newId()
      let created: List | null = null
      const failed = await saveNow(async (signal) => {
        const res = await supabase.from('lists').insert({ id, name: name.trim() }).select().abortSignal(signal).single()
        created = res.data as List | null
        return res
      })
      if (failed || !created) return { error: failed ?? 'Something went wrong' }
      const list: List = created
      setLists((prev) => [...prev.filter((l) => l.id !== id), list].sort((a, b) => a.name.localeCompare(b.name)))
      return { id }
    },
    [supabase, saveNow]
  )

  const renameList = useCallback(
    async (list: List, name: string) => {
      const failed = await saveNow((signal) =>
        supabase.from('lists').update({ name: name.trim() }).eq('id', list.id).abortSignal(signal)
      )
      if (!failed) setLists((prev) => prev.map((l) => (l.id === list.id ? { ...l, name: name.trim() } : l)))
      return failed
    },
    [supabase, saveNow]
  )

  const deleteList = useCallback(
    async (list: List) => {
      const failed = await saveNow((signal) => supabase.from('lists').delete().eq('id', list.id).abortSignal(signal))
      if (failed) showNotice({ text: `Not deleted: ${failed}` })
      else setLists((prev) => prev.filter((l) => l.id !== list.id))
      return !failed
    },
    [supabase, saveNow, showNotice]
  )

  const restoreList = useCallback(
    async (listId: string) => {
      const failed = await saveNow((signal) => supabase.rpc('restore_list', { p_id: listId }).abortSignal(signal))
      if (!failed) await refresh()
      return failed
    },
    [supabase, saveNow, refresh]
  )

  const removeMember = useCallback(
    async (listId: string, memberId: string) => {
      const failed = await saveNow((signal) =>
        supabase.from('list_members').delete().eq('list_id', listId).eq('user_id', memberId).abortSignal(signal)
      )
      if (failed) {
        showNotice({ text: `Not saved: ${failed}` })
        return false
      }
      setMembers((prev) => prev.filter((m) => !(m.list_id === listId && m.user_id === memberId)))
      if (memberId === userId) setLists((prev) => prev.filter((l) => l.id !== listId))
      return true
    },
    [supabase, saveNow, showNotice, userId]
  )

  // ---- item changes: shown immediately, saved in the background ----

  const orderedItems = (listId: string) => itemsRef.current.filter((i) => i.list_id === listId).sort(byPosition)

  const setItemsChecked = useCallback((ids: string[], checked: boolean) => {
    if (ids.length > 0) outboxRef.current?.add({ changeId: newId(), at: Date.now(), type: 'check', ids, checked })
  }, [])

  const place = useCallback((ids: string[], orders: number[]) => {
    outboxRef.current?.add({ changeId: newId(), at: Date.now(), type: 'place', ids, orders })
  }, [])

  const insertItems = useCallback((listId: string, texts: string[], orders: number[], isHeading: boolean) => {
    const now = new Date()
    const added: ListItem[] = texts.map((text, n) => ({
      id: newId(),
      list_id: listId,
      text,
      checked: !isHeading,
      is_heading: isHeading,
      sort_order: orders[n],
      created_at: now.toISOString(),
    }))
    outboxRef.current?.add({ changeId: newId(), at: now.getTime(), type: 'add', listId, items: added })
    return added
  }, [])

  const addItems = useCallback(
    (listId: string, texts: string[], sectionId: string | null = null) => {
      const current = orderedItems(listId)
      const known = new Map(current.filter((i) => !i.is_heading).map((i) => [textKey(i.text), i]))
      const fresh: string[] = []
      const existing: ListItem[] = []
      const seen = new Set<string>()
      for (const raw of texts) {
        const text = raw.trim().slice(0, MAX_ITEM_LENGTH).trim()
        const key = textKey(text)
        if (!key || seen.has(key)) continue
        seen.add(key)
        const match = known.get(key)
        if (match) existing.push(match)
        else fresh.push(text)
      }

      let firstId = existing[0]?.id ?? null
      if (fresh.length > 0) {
        // At the top, keeping the order they were typed or pasted in
        const plan = planAdd(current, sectionId, fresh.length)
        if (plan.place) place(plan.place.ids, plan.place.orders)
        firstId = insertItems(listId, fresh, plan.orders, false)[0].id
      }
      const toTick = existing.filter((i) => !i.checked).map((i) => i.id)
      setItemsChecked(toTick, true)

      if (existing.length === 1 && fresh.length === 0) {
        showNotice({ text: `"${existing[0].text}" was already on the list${toTick.length ? ', so it is now ticked' : ' and ticked'}.` })
      } else if (fresh.length + existing.length > 1) {
        const already = existing.length ? `, ${existing.length} already on the list` : ''
        showNotice({ text: `Added ${plural(fresh.length, 'item')}${already}.` })
      }
      return firstId
    },
    [place, insertItems, setItemsChecked, showNotice]
  )

  const addSection = useCallback(
    (listId: string, rawName: string) => {
      const name = rawName.trim().slice(0, MAX_ITEM_LENGTH).trim()
      const current = orderedItems(listId)
      const same = current.find((i) => i.is_heading && textKey(i.text) === textKey(name))
      if (same) return same.id
      // At the bottom, so existing items don't end up in it
      const last = current.at(-1)?.sort_order
      return insertItems(listId, [name], [last === undefined ? 0 : last + 1], true)[0].id
    },
    [insertItems]
  )

  const editItem = useCallback((item: ListItem, text: string) => {
    outboxRef.current?.add({ changeId: newId(), at: Date.now(), type: 'text', item, text, copyId: newId() })
  }, [])

  const restoreItem = useCallback((item: ListItem) => {
    outboxRef.current?.add({ changeId: newId(), at: Date.now(), type: 'restore', item })
  }, [])

  const deleteItem = useCallback(
    (item: ListItem) => {
      outboxRef.current?.add({ changeId: newId(), at: Date.now(), type: 'delete', id: item.id })
      const deleted = [...undoable.current, item]
      showNotice({
        text: deleted.length > 1 ? `Deleted ${deleted.length} items.` : `Deleted ${item.is_heading ? 'section ' : ''}"${item.text}".`,
        undo: () => {
          showNotice(null)
          deleted.forEach(restoreItem)
        },
      })
      undoable.current = deleted
    },
    [restoreItem, showNotice]
  )

  const untickAll = useCallback(
    (listId: string) => {
      const ids = itemsRef.current.filter((i) => i.list_id === listId && i.checked && !i.is_heading).map((i) => i.id)
      if (ids.length === 0) return
      setItemsChecked(ids, false)
      showNotice({
        text: `Unticked ${plural(ids.length, 'item')}.`,
        undo: () => {
          showNotice(null)
          setItemsChecked(ids, true)
        },
      })
    },
    [setItemsChecked, showNotice]
  )

  const moveItem = useCallback(
    (listId: string, itemId: string, ontoId: string) => {
      const ordered = orderedItems(listId)
      const at = (id: string) => ordered.findIndex((i) => i.id === id)
      const plan = planMove(ordered, at(itemId), at(ontoId))
      if (plan) place(plan.ids, plan.orders)
    },
    [place]
  )

  // ---- order of the lists: personal, so arranging a shared list doesn't move it for others ----

  const [listOrder, setListOrder] = usePreference<string[]>('listOrder', (raw) =>
    Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []
  )
  const orderedLists = useMemo(() => {
    const position = new Map(listOrder.map((id, n) => [id, n]))
    const at = (list: List) => position.get(list.id) ?? listOrder.length
    return [...lists].sort((a, b) => at(a) - at(b)) // keeps the order by name for the rest
  }, [lists, listOrder])

  const moveList = useCallback(
    (from: number, to: number) => {
      const ids = orderedLists.map((l) => l.id)
      ids.splice(to, 0, ...ids.splice(from, 1))
      setListOrder(ids)
    },
    [orderedLists, setListOrder]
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
    lists: orderedLists,
    moveList,
    loading,
    error,
    itemsFor: (id) => itemsByList.get(id) ?? [],
    itemCount: (id) => (itemsByList.get(id) ?? []).filter((i) => !i.is_heading).length,
    tickedCount: (id) => (itemsByList.get(id) ?? []).filter((i) => i.checked && !i.is_heading).length,
    membersFor: (id) => members.filter((m) => m.list_id === id),
    waitingCount,
    refresh,
    createList,
    renameList,
    deleteList,
    restoreList,
    removeMember,
    addItems,
    addSection,
    setItemsChecked,
    editItem,
    deleteItem,
    restoreItem,
    untickAll,
    moveItem,
    notice,
    showNotice,
  }

  return <ListsContext.Provider value={value}>{children}</ListsContext.Provider>
}
