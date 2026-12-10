// hb-optin: records marketing consent from the newsletter form.
// POST { email?, phone?, email_opt_in, sms_opt_in, sms_consent_disclosure?, source }
// (Checkout consent is recorded by hb-order.)

import { HttpError, clientIp, isEmail, json, serve, str } from '../_shared/http.ts'
import { db, throttle } from '../_shared/db.ts'

const SOURCES = ['newsletter_form', 'checkout_form', 'footer', 'popup']

serve(async (req, body) => {
  const ip = clientIp(req)
  await throttle('optin', ip, 10, 600)

  const email = str(body.email, 254)
  const phone = str(body.phone, 30)
  const emailOptIn = body.email_opt_in === true && !!email
  const smsOptIn = body.sms_opt_in === true && phone.replace(/\D/g, '').length >= 10
  if (email && !isEmail(email)) throw new HttpError(400, 'Please check your email address.')
  if (!emailOptIn && !smsOptIn) return json({ ok: true })

  const disclosure = smsOptIn ? str(body.sms_consent_disclosure, 1000) : ''
  if (smsOptIn && disclosure.length < 40) throw new HttpError(400, 'Text alerts need the consent wording.')

  const source = SOURCES.includes(str(body.source, 40)) ? str(body.source, 40) : 'newsletter_form'
  const { error } = await db().from('hb_optins').insert({
    email: email || null,
    phone: smsOptIn ? phone : null,
    email_opt_in: emailOptIn,
    sms_opt_in: smsOptIn,
    sms_consent_disclosure: smsOptIn ? disclosure : null,
    source,
    ip,
  })
  if (error) throw error
  return json({ ok: true })
})
