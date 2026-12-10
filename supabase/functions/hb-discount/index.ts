// hb-discount: public code tools.
//   validate        { code, subtotal }  -> { valid, code, discount, label } | { valid: false, message }
//                   (display only; hb-order re-checks the code against the real cart)
//   refer           { email }           -> { code }  a customer's share-with-a-friend code
//   affiliate_apply { email, name, social, audience } -> { code }
//   redeem          (old checkout pages) -> { ok: true }, a no-op; hb-order claims codes now

import { HttpError, clientIp, escapeHtml, isEmail, json, money, serve, slugify, str } from '../_shared/http.ts'
import { CLIENT, db, throttle } from '../_shared/db.ts'
import { checkCode } from '../_shared/pricing.ts'
import { emailOwner } from '../_shared/notify.ts'

const REFERRAL_PERCENT = 10
const REFERRAL_MAX_USES = 25
const AFFILIATE_PERCENT = 10
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I

function randomChars(n: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(n))
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('')
}

/** Insert a code, retrying with a new suffix if it already exists. */
async function createCode(prefix: string, row: Record<string, unknown>): Promise<string> {
  const sb = db()
  for (let i = 0; i < 6; i++) {
    const code = `${prefix}${randomChars(5)}`.slice(0, 32)
    const { error } = await sb.from('hb_discounts').insert({ code, ...row })
    if (!error) return code
    if (error.code !== '23505') throw error // anything but "already exists"
  }
  throw new HttpError(503, 'We couldn’t make a code just now. Please try again.')
}

serve(async (req, body) => {
  const ip = clientIp(req)
  const action = str(body.action, 40)
  const sb = db()

  switch (action) {
    case 'validate': {
      await throttle('code_check', ip, 30, 600)
      const subtotal = money(Number(body.subtotal))
      if (!(subtotal > 0) || subtotal > 100000) return json({ valid: false, message: 'Add something to your cart first.' })
      const r = await checkCode(body.code, subtotal)
      return json(r.valid ? { valid: true, code: r.code, discount: r.discount, label: r.label } : r)
    }

    case 'refer': {
      await throttle('refer', ip, 5, 3600)
      const email = str(body.email, 254).toLowerCase()
      if (!isEmail(email)) throw new HttpError(400, 'Please enter a valid email.')
      const { data: existing, error } = await sb
        .from('hb_discounts')
        .select('code')
        .eq('referrer_email', email)
        .order('created_at', { ascending: false })
        .limit(1)
      if (error) throw error
      if (existing && existing.length) return json({ code: existing[0].code })
      const code = await createCode('REF-', {
        kind: 'percent',
        value: REFERRAL_PERCENT,
        max_uses: REFERRAL_MAX_USES,
        referrer_email: email,
        note: 'Customer referral',
      })
      return json({ code })
    }

    case 'affiliate_apply': {
      await throttle('affiliate_apply', ip, 3, 3600)
      const email = str(body.email, 254).toLowerCase()
      const name = str(body.name, 120)
      const social = str(body.social, 200)
      const audience = str(body.audience, 500)
      if (!isEmail(email)) throw new HttpError(400, 'Please enter a valid email.')
      if (name.length < 2) throw new HttpError(400, 'Please enter your name.')

      const { data: aff, error: affErr } = await sb.from('hb_affiliates').select('status').eq('email', email).maybeSingle()
      if (affErr) throw affErr
      if (aff && aff.status === 'removed') {
        throw new HttpError(403, 'This email can’t join the program. Email hubsbabydoll@gmail.com with questions.')
      }

      // Same person applying again gets their existing code back.
      const { data: codes, error: codeErr } = await sb
        .from('hb_discounts')
        .select('code')
        .eq('affiliate_email', email)
        .order('created_at', { ascending: false })
        .limit(1)
      if (codeErr) throw codeErr
      if (codes && codes.length) return json({ code: codes[0].code })

      if (!aff) {
        const { error } = await sb.from('hb_affiliates').insert({ email, name, social, audience })
        if (error && error.code !== '23505') throw error
      }
      const prefix = (slugify(name).replace(/-/g, '').toUpperCase().slice(0, 10) || 'HB') + '-'
      const code = await createCode(prefix, {
        kind: 'percent',
        value: AFFILIATE_PERCENT,
        max_uses: null,
        affiliate_email: email,
        note: `Affiliate: ${name}`.slice(0, 200),
      })

      // Lead row for the dashboard, written here instead of by the browser.
      const message =
        `NEW AFFILIATE, hubsandbabydoll.com\n\nName: ${name}\nEmail: ${email}\n` +
        (social ? `Social: ${social}\n` : '') +
        (audience ? `Audience: ${audience}\n` : '') +
        `Code issued: ${code}`
      const { error: leadErr } = await sb
        .from('client_leads')
        .insert({ client: CLIENT, kind: 'affiliate', name, email, service: `Affiliate · code ${code}`, message })
      if (leadErr) console.error('affiliate lead insert failed', leadErr)

      await emailOwner(
        `New affiliate: ${name}`,
        `<p>${escapeHtml(name)} (${escapeHtml(email)}) joined the affiliate program.</p>` +
          (social ? `<p>Social: ${escapeHtml(social)}</p>` : '') +
          (audience ? `<p>Audience: ${escapeHtml(audience)}</p>` : '') +
          `<p>Code: <strong>${escapeHtml(code)}</strong>. Pause them any time in the dashboard.</p>`,
        message,
      )
      return json({ code })
    }

    case 'redeem':
      return json({ ok: true })

    default:
      throw new HttpError(400, 'Unknown action.')
  }
})
