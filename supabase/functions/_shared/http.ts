// Small HTTP helpers shared by every function.

/** Sites allowed to call these functions from a browser. */
const ALLOWED_ORIGINS = (
  Deno.env.get('ALLOWED_ORIGINS') ||
  'https://hubsandbabydoll.com,https://www.hubsandbabydoll.com,http://localhost:3000'
)
  .split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean)

/** Largest JSON body accepted (product photo uploads are the biggest). */
const MAX_BODY_BYTES = 9 * 1024 * 1024

export function corsHeaders(req: Request): Record<string, string> {
  const origin = (req.headers.get('origin') || '').replace(/\/$/, '')
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0] || ''
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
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
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

// deno-lint-ignore no-explicit-any
export type Body = Record<string, any>

function withCors(res: Response, req: Request): Response {
  for (const [k, v] of Object.entries(corsHeaders(req))) res.headers.set(k, v)
  return res
}

/**
 * Wrap a handler: answers CORS preflight, parses the JSON body (size-capped),
 * and turns thrown HttpErrors into the { error } shape the site's screens
 * display. Unexpected errors are logged and returned as a generic message,
 * so database details never reach the browser.
 */
export function serve(handler: (req: Request, body: Body) => Promise<Response>) {
  Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
    if (req.method !== 'POST') return withCors(json({ error: 'Use POST.' }, 405), req)
    try {
      const declared = Number(req.headers.get('content-length') || 0)
      if (declared > MAX_BODY_BYTES) throw new HttpError(413, 'That request is too large.')
      const text = await req.text()
      if (text.length > MAX_BODY_BYTES) throw new HttpError(413, 'That request is too large.')
      let body: Body = {}
      try {
        const parsed = text ? JSON.parse(text) : {}
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed
        else throw new Error('not an object')
      } catch {
        throw new HttpError(400, 'Send a JSON body.')
      }
      return withCors(await handler(req, body), req)
    } catch (e) {
      if (e instanceof HttpError) return withCors(json({ error: e.message }, e.status), req)
      console.error(e)
      return withCors(json({ error: 'Something went wrong on our end. Please try again.' }, 500), req)
    }
  })
}

/** Caller's IP as the platform reports it. Used only for rate limiting. */
export function clientIp(req: Request): string {
  const fwd = req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || ''
  return fwd.split(',')[0].trim().slice(0, 64) || 'unknown'
}

export const str = (v: unknown, max = 500): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : ''

export const isEmail = (v: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 254

export const money = (n: number): number => Math.round((Number(n) || 0) * 100) / 100

export const cents = (n: number): number => Math.round((Number(n) || 0) * 100)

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

/** Escape text for an HTML email body. */
export const escapeHtml = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Required secret; a missing one is a setup problem, reported generically. */
export function secret(name: string): string {
  const v = Deno.env.get(name)
  if (!v) {
    console.error(`Missing secret: ${name}`)
    throw new HttpError(500, 'The server is not configured yet.')
  }
  return v
}
