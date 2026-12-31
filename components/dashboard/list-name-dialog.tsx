'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useLists, type List } from './lists-provider'

interface ListNameDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Rename this list. Leave out to create a new one. */
  list?: List
}

export function ListNameDialog({ open, onOpenChange, list }: ListNameDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{list ? 'Rename list' : 'New list'}</DialogTitle>
          <DialogDescription>
            {list ? 'Everyone the list is shared with sees the new name.' : 'For groceries, house jobs, school or anything else.'}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so it always starts fresh */}
        <NameForm list={list} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function NameForm({ list, onClose }: { list?: List; onClose: () => void }) {
  const { createList, renameList } = useLists()
  const router = useRouter()
  const [name, setName] = useState(list?.name ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    setError(null)
    if (list) {
      const failed = await renameList(list, name)
      setSaving(false)
      if (failed) setError(failed)
      else onClose()
      return
    }
    const result = await createList(name)
    setSaving(false)
    if ('error' in result) {
      setError(result.error)
      return
    }
    onClose()
    router.push(`/dashboard?list=${result.id}`)
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="e.g. Costco"
        maxLength={100}
        aria-label="List name"
        disabled={saving}
      />
      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || !name.trim()}>
          {saving ? 'Saving…' : list ? 'Rename' : 'Create list'}
        </Button>
      </DialogFooter>
    </form>
  )
}
