import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { HttpError } from './http.ts'

/** Brand key used in client_leads.client. Must match CLIENT in the site code. */
export const CLIENT = 'hubsandbabydoll'

let cached: SupabaseClient | null = null

/** Service-role client. Never expose this key to the browser. */
export function db(): SupabaseClient {
  if (cached) return cached
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new HttpError(500, 'The server is not configured yet.')
  cached = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  return cached
}

/**
 * Sliding-window limiter backed by hb_rate_events. Returns true when the call
 * is allowed (and records it); false when the limit is already used up.
 */
export async function rateLimit(
  bucket: string,
  key: string,
  max: number,
  windowSeconds: number,
): Promise<boolean> {
  const sb = db()
  const since = new Date(Date.now() - windowSeconds * 1000).toISOString()
  const { count, error } = await sb
    .from('hb_rate_events')
    .select('id', { count: 'exact', head: true })
    .eq('bucket', bucket)
    .eq('key', key)
    .gte('created_at', since)
  if (error) throw error
  if ((count ?? 0) >= max) return false
  await sb.from('hb_rate_events').insert({ bucket, key })
  // Tidy up old rows now and then.
  if (Math.random() < 0.02) {
    await sb
      .from('hb_rate_events')
      .delete()
      .lt('created_at', new Date(Date.now() - 2 * 86400 * 1000).toISOString())
  }
  return true
}

/** Count events without recording one (used to check login failures). */
export async function rateCount(bucket: string, key: string, windowSeconds: number): Promise<number> {
  const since = new Date(Date.now() - windowSeconds * 1000).toISOString()
  const { count, error } = await db()
    .from('hb_rate_events')
    .select('id', { count: 'exact', head: true })
    .eq('bucket', bucket)
    .eq('key', key)
    .gte('created_at', since)
  if (error) throw error
  return count ?? 0
}

export async function recordEvent(bucket: string, key: string): Promise<void> {
  await db().from('hb_rate_events').insert({ bucket, key })
}

/** Throw when a public endpoint is being hit too often from one address. */
export async function throttle(
  bucket: string,
  ip: string,
  max: number,
  windowSeconds: number,
): Promise<void> {
  const ok = await rateLimit(bucket, ip, max, windowSeconds)
  if (!ok) throw new HttpError(429, 'Too many requests. Please wait a minute and try again.')
}

/** Escape a value for use inside a Postgres LIKE pattern. */
export const likeEscape = (v: string): string => v.replace(/[\\%_]/g, (c) => '\\' + c)
