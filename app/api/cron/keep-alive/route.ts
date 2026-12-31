import { createClient } from '@supabase/supabase-js'
import type { NextRequest } from 'next/server'

// Called by the Vercel cron jobs in vercel.json. Runs small read-only queries so
// the free Supabase project keeps seeing database activity and isn't paused.
// It uses the anon key with no session, so RLS returns no rows; the queries
// still reach the database, which is all that matters here.
const TABLES = ['tasks', 'projects'] as const

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) {
    console.error('keep-alive: missing Supabase environment variables')
    return Response.json({ ok: false }, { status: 500 })
  }

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const results = await Promise.all(
    TABLES.map((table) => supabase.from(table).select('id').limit(1))
  )

  const failed = results.flatMap(({ error }, i) =>
    error ? [`${TABLES[i]}: ${error.message}`] : []
  )
  if (failed.length > 0) {
    console.error('keep-alive: query failed', failed)
    return Response.json({ ok: false }, { status: 500 })
  }

  return Response.json({ ok: true })
}
