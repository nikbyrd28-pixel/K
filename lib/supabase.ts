/**
 * Backend connection for the Hubs & Babydoll site.
 *
 * Set these two variables in Vercel (Project Settings > Environment Variables)
 * to point the whole site at a different Supabase project:
 *
 *   NEXT_PUBLIC_SUPABASE_URL       https://<project-ref>.supabase.co
 *   NEXT_PUBLIC_SUPABASE_ANON_KEY  the project's "anon" public key
 *
 * The anon key is public by design. The service-role key must never appear
 * in this repo or in any NEXT_PUBLIC_ variable.
 *
 * The fallbacks below are the original project. Delete them once the new
 * project is live so the site can never silently talk to the old one.
 */
const LEGACY_URL = 'https://qgbjiqdwzgkjkmqyjsmc.supabase.co'
const LEGACY_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFnYmppcWR3emdramttcXlqc21jIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQzNzc1NTEsImV4cCI6MjA5OTk1MzU1MX0.Naocw-B0B6Z7CLg197yxLezd58a6f5XoMLEiea5b0Ro'

export const SUPA_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || LEGACY_URL).replace(/\/$/, '')
export const SUPA_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || LEGACY_KEY

/** Header set for calls to the REST API and edge functions. */
export const supaHeaders = (extra: Record<string, string> = {}) => ({
  apikey: SUPA_KEY,
  Authorization: `Bearer ${SUPA_KEY}`,
  ...extra,
})

/** Edge function URL, e.g. fn('hb-admin'). */
export const fn = (name: string) => `${SUPA_URL}/functions/v1/${name}`
