'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useLists } from './lists-provider'

interface SectionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  listId: string
  onAdded: (sectionId: string) => void
}

export function SectionDialog({ open, onOpenChange, listId, onAdded }: SectionDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add section</DialogTitle>
          <DialogDescription>Groups the items below it. Drag items into it, or add new ones with its + button.</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so it always starts empty */}
        <SectionForm listId={listId} onAdded={onAdded} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function SectionForm({ listId, onAdded, onClose }: { listId: string; onAdded: (id: string) => void; onClose: () => void }) {
  const { addSection } = useLists()
  const [name, setName] = useState('')

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    onAdded(addSection(listId, name))
    onClose()
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Frozen" maxLength={100} aria-label="Section name" />
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!name.trim()}>
          Add section
        </Button>
      </DialogFooter>
    </form>
  )
}
