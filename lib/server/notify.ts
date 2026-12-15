import 'server-only'

/**
 * Server-only helpers for the site's API routes: email through Resend, a
 * small per-IP rate limit, and input cleaning. Nothing here ever reaches the
 * browser.
 *
 * Vercel environment variables:
 *   RESEND_API_KEY   Resend API key (server only)
 *   ORDER_EMAIL      where order and signup alerts go (default: the shop inbox)
 *   ORDER_FROM       verified sender, e.g. "Hubs & Babydoll <orders@hubsandbabydoll.com>"
 */

export const SHOP_EMAIL = process.env.ORDER_EMAIL || 'hubsbabydoll@gmail.com'
const FROM = process.env.ORDER_FROM || 'Hubs & Babydoll <orders@hubsandbabydoll.com>'

export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY)

export const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Send a plain-text email (also rendered as simple HTML). Throws on failure. */
export async function sendEmail(opts: { to: string | string[]; subject: string; text: string; replyTo?: string }) {
  const key = process.env.RESEND_API_KEY
  if (!key) throw new Error('email not configured')
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: FROM,
      to: opts.to,
      subject: opts.subject.slice(0, 200),
      text: opts.text,
      html: `<pre style="font-family:system-ui,sans-serif;font-size:15px;white-space:pre-wrap">${escapeHtml(opts.text)}</pre>`,
      reply_to: opts.replyTo && isEmail(opts.replyTo) ? opts.replyTo : undefined,
    }),
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error('Resend send failed', res.status, body.slice(0, 300))
    throw new Error('email failed')
  }
}

// Best-effort rate limit. Serverless instances don't share memory, so this
// slows down abuse from one address rather than guaranteeing a hard cap.
const hits = new Map<string, number[]>()
export function rateLimited(req: Request, bucket: string, max: number, windowMs: number) {
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown'
  const key = `${bucket}:${ip}`
  const now = Date.now()
  const recent = (hits.get(key) || []).filter((t) => now - t < windowMs)
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 5000) hits.clear()
  return recent.length > max
}

/** Read a JSON body with a size cap. Returns null if it isn't valid. */
export async function readJson(req: Request, maxBytes = 20_000): Promise<Record<string, unknown> | null> {
  try {
    const text = await req.text()
    if (text.length > maxBytes) return null
    const data = JSON.parse(text)
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null
  } catch {
    return null
  }
}
