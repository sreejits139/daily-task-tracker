'use client'

import { useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'

function friendlyError(code: string | undefined, message: string) {
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') {
    return 'Too many emails were requested. Wait a while, then try again.'
  }
  if (code === 'email_address_not_authorized') {
    return "This app can't send email to that address yet. Ask the app owner to reset the password."
  }
  return message
}

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    // The callback recognises reset links and sends them on to /reset-password
    const { error: resetError } = await createClient().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/auth/callback`,
    })
    setLoading(false)
    if (resetError) setError(friendlyError(resetError.code, resetError.message))
    else setSent(true)
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold">{sent ? 'Check your email' : 'Forgot your password?'}</CardTitle>
          <CardDescription>
            {sent ? (
              <>
                If <strong className="break-all">{email.trim()}</strong> has an account, a reset link is on its way.
              </>
            ) : (
              "Enter your email and we'll send you a link to set a new one"
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sent ? (
            <p className="text-sm text-slate-600">
              Open the link in <strong>this same browser</strong>. If nothing arrives in a few minutes, check your spam folder.
            </p>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="email" className="text-sm font-medium">
                  Email
                </label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  disabled={loading}
                />
              </div>
              {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</div>}
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? 'Sending...' : 'Send reset link'}
              </Button>
            </form>
          )}
        </CardContent>
        <CardFooter>
          <Link href="/login" className="w-full text-center text-sm font-medium text-slate-900 hover:underline">
            Back to sign in
          </Link>
        </CardFooter>
      </Card>
    </div>
  )
}
