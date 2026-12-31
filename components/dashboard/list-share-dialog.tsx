'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { format } from 'date-fns'
import { Check, Copy, Share2, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { Database } from '@/lib/database.types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { friendlyListError, useLists, type List } from './lists-provider'

type Invite = Database['public']['Tables']['list_invites']['Row']

interface ListShareDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  list: List
}

export function ListShareDialog({ open, onOpenChange, list }: ListShareDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="pr-6">Share &ldquo;{list.name}&rdquo;</DialogTitle>
          <DialogDescription>
            They can add, edit and delete items. Only you can rename or delete the list.
          </DialogDescription>
        </DialogHeader>
        <ShareForm list={list} />
      </DialogContent>
    </Dialog>
  )
}

function ShareForm({ list }: { list: List }) {
  const supabase = useMemo(() => createClient(), [])
  const { membersFor, removeMember } = useLists()
  const members = membersFor(list.id)
  const [invites, setInvites] = useState<Invite[]>([])
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadInvites = useCallback(async () => {
    const { data, error: qError } = await supabase
      .from('list_invites')
      .select('*')
      .eq('list_id', list.id)
      .order('created_at', { ascending: false })
    if (qError) setError(friendlyListError(`${qError.code} ${qError.message}`))
    else setInvites((data ?? []) as Invite[])
  }, [supabase, list.id])

  useEffect(() => {
    // Async load: state is only set after the network round-trip
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadInvites()
  }, [loadInvites])

  const createInvite = async (rawEmail: string) => {
    const address = rawEmail.trim().toLowerCase()
    setError(null)
    if (address === list.owner_email.toLowerCase()) return setError('That is your own email address.')
    if (members.some((m) => m.email.toLowerCase() === address)) return setError(`${address} already has this list.`)
    setBusy(true)
    // Replace any earlier invite for the same person, so only the newest link works
    const removed = await supabase.from('list_invites').delete().eq('list_id', list.id).eq('email', address)
    const failed = removed.error ?? (await supabase.from('list_invites').insert({ list_id: list.id, email: address })).error
    if (failed) setError(friendlyListError(`${failed.code} ${failed.message}`))
    else setEmail('')
    await loadInvites()
    setBusy(false)
  }

  const cancelInvite = async (invite: Invite) => {
    const { error: dError } = await supabase.from('list_invites').delete().eq('token', invite.token)
    if (dError) setError(friendlyListError(`${dError.code} ${dError.message}`))
    await loadInvites()
  }

  return (
    <div className="min-w-0 space-y-5">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (email.trim() && !busy) void createInvite(email)
        }}
        className="flex gap-2"
      >
        <Input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Their email address"
          aria-label="Their email address"
          autoCapitalize="none"
          disabled={busy}
        />
        <Button type="submit" disabled={busy || !email.trim()}>
          {busy ? 'Creating…' : 'Create link'}
        </Button>
      </form>

      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</div>}

      {invites.length > 0 && (
        <section>
          <h3 className="mb-1 text-sm font-medium text-slate-900">Waiting to join</h3>
          <p className="mb-2 text-xs text-slate-500">
            Send each person their link right away. It lasts 5 minutes, works once, and only when they sign in with that email.
          </p>
          <ul className="space-y-2">
            {invites.map((invite) => (
              <InviteRow
                key={invite.token}
                invite={invite}
                listName={list.name}
                onCancel={() => cancelInvite(invite)}
                onRenew={() => createInvite(invite.email)}
              />
            ))}
          </ul>
        </section>
      )}

      {members.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-medium text-slate-900">Shared with</h3>
          <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
            {members.map((m) => (
              <li key={m.user_id} className="flex items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-sm text-slate-700">{m.email}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (window.confirm(`Stop sharing "${list.name}" with ${m.email}?`)) void removeMember(list.id, m.user_id)
                  }}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function InviteRow({
  invite,
  listName,
  onCancel,
  onRenew,
}: {
  invite: Invite
  listName: string
  onCancel: () => void
  onRenew: () => void
}) {
  const [copied, setCopied] = useState(false)
  const [expired, setExpired] = useState(() => new Date(invite.expires_at) <= new Date())
  // Links are short-lived: switch to "expired" on time while the dialog is open
  useEffect(() => {
    const check = () => setExpired(new Date(invite.expires_at) <= new Date())
    const timer = setInterval(check, 1000)
    return () => clearInterval(timer)
  }, [invite.expires_at])
  const link = `${window.location.origin}/invite/${invite.token}`
  const canShare = typeof navigator.share === 'function'

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy this link:', link)
    }
  }

  const share = async () => {
    try {
      await navigator.share({ text: `Join my "${listName}" list (sign in with ${invite.email}):`, url: link })
    } catch {
      /* closed without sharing */
    }
  }

  return (
    <li className="rounded-md border border-slate-200 p-3">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-slate-700">{invite.email}</p>
          <p className="text-xs text-slate-500">
            {expired ? 'Link expired' : `Link works until ${format(new Date(invite.expires_at), 'h:mm a')}`}
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label={`Cancel invite for ${invite.email}`}
          title="Cancel invite"
          className="rounded p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-2 flex gap-2">
        {expired ? (
          <Button size="sm" variant="outline" onClick={onRenew}>
            Create a new link
          </Button>
        ) : (
          <>
            <Button size="sm" variant="outline" onClick={copy}>
              {copied ? <Check /> : <Copy />}
              {copied ? 'Copied' : 'Copy link'}
            </Button>
            {canShare && (
              <Button size="sm" variant="outline" onClick={share}>
                <Share2 /> Send
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  )
}
