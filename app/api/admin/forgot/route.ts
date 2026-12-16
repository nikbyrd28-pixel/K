import { NextResponse } from 'next/server'
import { canChangeOnSite, newResetToken, sameOrigin } from '@/lib/server/admin-auth'
import { emailConfigured, rateLimited, sendEmail, SHOP_EMAIL } from '@/lib/server/notify'

/**
 * Email a reset link. It only ever goes to the shop's own inbox, never to an
 * address typed into the form, so nobody else can request one for themselves.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 })
  if (!canChangeOnSite() || !emailConfigured()) {
    return NextResponse.json({ error: 'Password reset isn’t switched on yet. Ask Nik to reset it for you.' }, { status: 503 })
  }
  if (rateLimited(req, 'admin-forgot', 3, 60 * 60_000)) {
    return NextResponse.json({ error: 'A link was sent recently. Check your email, or try again in an hour.' }, { status: 429 })
  }
  const token = await newResetToken()
  if (!token) return NextResponse.json({ error: 'Password reset isn’t available right now. Please try again soon.' }, { status: 503 })
  // Fixed address, never taken from the request, so a forged Host can't redirect the link.
  const origin = (process.env.SITE_URL || 'https://hubsandbabydoll.com').replace(/\/+$/, '')
  const link = `${origin}/admin/reset#token=${encodeURIComponent(token)}`
  try {
    await sendEmail({
      to: SHOP_EMAIL,
      subject: 'Reset your Hubs & Babydoll shop password',
      text: [
        'Someone asked to reset the password for your shop dashboard.',
        '',
        'To choose a new password, open this link within 30 minutes:',
        link,
        '',
        'The link works once. If you didn’t ask for this, ignore this email and your password stays the same.',
      ].join('\n'),
    })
  } catch {
    return NextResponse.json({ error: 'Couldn’t send the email. Please try again in a few minutes.' }, { status: 502 })
  }
  const shown = SHOP_EMAIL.replace(/^(.).*?(@.*)$/, '$1•••$2')
  return NextResponse.json({ ok: true, sentTo: shown })
}
