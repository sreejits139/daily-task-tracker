import type { Metadata } from 'next'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { AcceptInvite } from './accept-invite'

export const metadata: Metadata = {
  title: 'Join a shared list · Task Tracker',
  description: 'You have been invited to a shared list',
  referrer: 'no-referrer',
  robots: { index: false },
}

// Opening the page never uses up the invite (chat apps open links to preview
// them); only the Join button does.
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const next = encodeURIComponent(`/invite/${token}`)

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl font-bold">Join a shared list</CardTitle>
          <CardDescription>
            {user
              ? 'You will be able to add, edit and delete items on this list.'
              : 'Someone shared a list with you. Use the email address they invited.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {user ? (
            <AcceptInvite token={token} email={user.email ?? ''} />
          ) : (
            <div className="flex flex-col gap-2">
              <Button asChild>
                <Link href={`/signup?next=${next}`}>Create an account</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href={`/login?next=${next}`}>I already have an account</Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
