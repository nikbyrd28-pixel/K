import { NextResponse } from 'next/server'
import { clean, emailConfigured, isEmail, rateLimited, readJson, sendEmail, SHOP_EMAIL } from '@/lib/server/notify'

/**
 * Newsletter signups and affiliate applications. Each one is emailed to the
 * shop, so her inbox keeps a dated record (including the exact text-message
 * consent wording the person agreed to). Newsletter emails are also added to
 * the Resend contact list when RESEND_SEGMENT_ID is set.
 */
export async function POST(req: Request) {
  if (!emailConfigured()) return NextResponse.json({ error: 'Signups are not set up yet.' }, { status: 503 })
  if (rateLimited(req, 'signup', 6, 10 * 60_000)) {
    return NextResponse.json({ error: 'Too many tries. Please wait a few minutes.' }, { status: 429 })
  }
  const body = await readJson(req, 8_000)
  if (!body) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })

  // Bots fill every field; people never see this one.
  if (clean(body.website, 200)) return NextResponse.json({ ok: true })

  const kind = body.kind === 'affiliate' ? 'affiliate' : 'newsletter'
  const email = clean(body.email, 200)
  const name = clean(body.name, 100)
  const phone = clean(body.phone, 40)
  const smsOptIn = body.smsOptIn === true && phone.replace(/\D/g, '').length >= 10
  const smsDisclosure = clean(body.smsDisclosure, 1000)
  if (!isEmail(email)) return NextResponse.json({ error: 'Please enter a valid email.' }, { status: 400 })
  if (kind === 'affiliate' && name.length < 2) return NextResponse.json({ error: 'Please enter your name.' }, { status: 400 })

  const when = new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })
  const text =
    kind === 'affiliate'
      ? `NEW AFFILIATE APPLICATION — hubsandbabydoll.com\n${when} ET\n\nName: ${name}\nEmail: ${email}\n` +
        (clean(body.social, 300) ? `Social: ${clean(body.social, 300)}\n` : '') +
        (clean(body.audience, 500) ? `Audience: ${clean(body.audience, 500)}\n` : '') +
        `\nReply to this email to welcome them and send their discount code.`
      : `NEW SIGNUP — hubsandbabydoll.com\n${when} ET\n\nEmail: ${email}\n` +
        (smsOptIn ? `Texts: opted in at ${phone} on ${when} ET. Disclosure shown:\n"${smsDisclosure}"\n` : '') +
        `Source: ${clean(body.source, 60) || 'website'}`

  try {
    await sendEmail({
      to: SHOP_EMAIL,
      subject: kind === 'affiliate' ? `Affiliate application from ${name}` : `New ${smsOptIn ? 'email + text' : 'email'} signup`,
      text,
      replyTo: email,
    })
  } catch {
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 502 })
  }

  const segmentId = process.env.RESEND_SEGMENT_ID
  if (kind === 'newsletter' && segmentId) {
    await fetch('https://api.resend.com/contacts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, unsubscribed: false, segments: [{ id: segmentId }] }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {})
  }

  return NextResponse.json({ ok: true })
}
