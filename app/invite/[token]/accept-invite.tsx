'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'

export function AcceptInvite({ token, email }: { token: string; email: string }) {
  const router = useRouter()
  const [joining, setJoining] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const join = async () => {
    setJoining(true)
    setError(null)
    const { data, error: rpcError } = await createClient().rpc('accept_list_invite', { p_token: token })
    if (!rpcError) {
      router.push(`/dashboard?list=${data}`)
      return
    }
    setJoining(false)
    if (/invite_wrong_email/.test(rpcError.message)) {
      setError(`This invite is for a different email address. You are signed in as ${email}.`)
    } else if (/invite_invalid|uuid/.test(rpcError.message)) {
      setError('This link has expired or was already used. If you already joined, the list is under Lists. Otherwise ask for a new link.')
    } else {
      setError("Couldn't join the list. Check your connection and try again.")
    }
  }

  const switchAccount = async () => {
    // Only this browser: don't sign the account out on other devices
    await createClient().auth.signOut({ scope: 'local' })
    router.push(`/login?next=${encodeURIComponent(`/invite/${token}`)}`)
    router.refresh()
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        Signed in as <strong className="break-all">{email}</strong>
      </p>
      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      <Button className="w-full" onClick={join} disabled={joining}>
        {joining ? 'Joining…' : 'Join list'}
      </Button>
      <div className="flex justify-between text-sm">
        <button type="button" onClick={switchAccount} className="text-slate-600 underline-offset-2 hover:underline">
          Use a different account
        </button>
        <Link href="/dashboard?view=lists" className="text-slate-600 underline-offset-2 hover:underline">
          Go to my lists
        </Link>
      </div>
    </div>
  )
}
