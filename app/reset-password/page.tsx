import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ResetPasswordForm } from './reset-password-form'

/** Reached from a reset email: /auth/callback signs the person in first. */
export default async function ResetPasswordPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/forgot-password')

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold">Set a new password</CardTitle>
          <CardDescription>
            For <strong className="break-all">{user.email}</strong>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ResetPasswordForm email={user.email ?? ''} />
        </CardContent>
      </Card>
    </div>
  )
}
