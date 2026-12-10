// Small HTTP helpers shared by every function.

export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
}

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

// deno-lint-ignore no-explicit-any
export type Body = Record<string, any>

/**
 * Wrap a handler: answers CORS preflight, parses the JSON body, and turns
 * thrown HttpErrors into the { error } shape the site's screens display.
 * Unexpected errors are logged and returned as a generic message.
 */
export function serve(handler: (req: Request, body: Body) => Promise<Response>) {
  Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
    if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405)
    try {
      let body: Body = {}
      try {
        const parsed = await req.json()
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed
      } catch {
        throw new HttpError(400, 'Send a JSON body.')
      }
      return await handler(req, body)
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status)
      console.error(e)
      return json({ error: 'Something went wrong on our end. Please try again.' }, 500)
    }
  })
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || ''
  return fwd.split(',')[0].trim().slice(0, 64) || 'unknown'
}

export const str = (v: unknown, max = 500): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : ''

export const isEmail = (v: string): boolean => /^\S+@\S+\.\S+$/.test(v) && v.length <= 254

export const money = (n: number): number => Math.round((Number(n) || 0) * 100) / 100

export function slugify(v: string): string {
  return v
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
}
