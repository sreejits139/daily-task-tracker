'use client'

import { useEffect, useMemo, useState } from 'react'
import { formatDistanceToNow } from 'date-fns'
import { createClient } from '@/lib/supabase/client'
import type { Database } from '@/lib/database.types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { friendlyListError, useLists, type List } from './lists-provider'

type DeletedItem = Database['public']['Tables']['deleted_list_items']['Row']
type DeletedList = Database['public']['Tables']['deleted_lists']['Row']

interface Entry {
  id: string
  title: string
  detail: string
  restore: () => Promise<string | null>
}

/** Deleted items of one list, or deleted lists when `list` is left out. */
export function RecentlyDeletedDialog({
  open,
  onOpenChange,
  list,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  list?: List
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Recently deleted</DialogTitle>
          <DialogDescription>
            {list ? `Items deleted from "${list.name}" in the last 30 days.` : 'Lists you deleted in the last 30 days.'}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so it always loads fresh */}
        <DeletedEntries list={list} />
      </DialogContent>
    </Dialog>
  )
}

function DeletedEntries({ list }: { list?: List }) {
  const supabase = useMemo(() => createClient(), [])
  const { restoreItem, restoreList } = useLists()
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const listId = list?.id

  useEffect(() => {
    let cancelled = false
    const ago = (date: string) => formatDistanceToNow(new Date(date), { addSuffix: true })

    const load = async () => {
      const query = listId
        ? supabase.from('deleted_list_items').select('*').eq('list_id', listId)
        : supabase.from('deleted_lists').select('id, name, item_count, deleted_at')
      const { data, error: qError } = await query.order('deleted_at', { ascending: false }).limit(200)
      if (cancelled) return
      if (qError) return setError(friendlyListError(`${qError.code} ${qError.message}`))
      setEntries(
        listId
          ? (data as unknown as DeletedItem[]).map(({ deleted_at, ...item }) => ({
              id: item.id,
              title: item.text,
              detail: `${item.is_heading ? 'Section · ' : ''}${ago(deleted_at)}`,
              restore: async () => {
                restoreItem(item)
                return null
              },
            }))
          : (data as unknown as DeletedList[]).map((l) => ({
              id: l.id,
              title: l.name,
              detail: `${l.item_count} item${l.item_count === 1 ? '' : 's'} · ${ago(l.deleted_at)}`,
              restore: () => restoreList(l.id),
            }))
      )
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [supabase, listId, restoreItem, restoreList])

  const restore = async (entry: Entry) => {
    setBusyId(entry.id)
    setError(null)
    const failed = await entry.restore()
    setBusyId(null)
    if (failed) setError(failed)
    else setEntries((prev) => prev?.filter((e) => e.id !== entry.id) ?? null)
  }

  return (
    <>
      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {entries === null ? (
        !error && <p className="py-6 text-center text-sm text-slate-500">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">Nothing here.</p>
      ) : (
        <ul className="min-h-0 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center gap-2 py-2 pl-3 pr-2">
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm text-slate-900">{entry.title}</span>
                <span className="block text-xs text-slate-500">{entry.detail}</span>
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={busyId !== null}
                onClick={() => void restore(entry)}
                aria-label={`Restore ${entry.title}`}
              >
                Restore
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
