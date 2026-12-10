'use client'

import { useState } from 'react'
import { Loader2, Check } from 'lucide-react'

import { SUPA_URL, SUPA_KEY } from '@/lib/supabase'
const CLIENT = 'hubsandbabydoll'
const OPTIN_FN = `${SUPA_URL}/functions/v1/hb-optin`

// A2P-required disclosure — exact wording stored in DB for carrier audit trail
const SMS_DISCLOSURE =
  'By providing your phone number and checking this box, you agree to receive recurring ' +
  'automated marketing text messages from Hubs & Babydoll at the number provided. ' +
  'Msg & data rates may apply. Consent is not a condition of purchase. ' +
  'Text STOP to cancel, HELP for help. Message frequency varies.'

export function Newsletter() {
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [smsOptIn, setSmsOptIn] = useState(false)
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')

  const phoneReady = phone.replace(/\D/g, '').length >= 10

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setState('error')
      return
    }
    setState('loading')
    try {
      // Record lead in TB Command (existing CRM flow)
      const res = await fetch(`${SUPA_URL}/rest/v1/client_leads`, {
        method: 'POST',
        headers: {
          apikey: SUPA_KEY,
          Authorization: `Bearer ${SUPA_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          client: CLIENT,
          kind: 'subscriber',
          email: email.trim(),
          phone: phone.trim() || null,
          service: 'Newsletter signup',
          message: 'Joined the list from the website',
        }),
      })
      if (!res.ok) throw new Error()

      // Record marketing consent — fire-and-forget, never blocks the user
      fetch(OPTIN_FN, {
        method: 'POST',
        headers: {
          apikey: SUPA_KEY,
          Authorization: `Bearer ${SUPA_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: email.trim(),
          phone: phone.trim() || null,
          email_opt_in: true,
          sms_opt_in: smsOptIn && phoneReady,
          sms_consent_disclosure: smsOptIn && phoneReady ? SMS_DISCLOSURE : null,
          source: 'newsletter_form',
        }),
      }).catch(() => {})

      setState('done')
      setEmail('')
      setPhone('')
      setSmsOptIn(false)
    } catch {
      setState('error')
    }
  }

  return (
    <section className="border-t border-border bg-secondary">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20 text-center">
        <h2 className="text-3xl lg:text-4xl mb-3 text-balance">Hear about restocks first</h2>
        <p className="text-muted-foreground leading-relaxed mb-8 text-pretty">
          Small batches sell out. Join the list and we&apos;ll email you when new scents and boxes are ready.
        </p>

        {state === 'done' ? (
          <p className="inline-flex items-center gap-2 font-medium" role="status">
            <Check className="w-5 h-5" /> You&apos;re on the list. Thank you!
          </p>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-2 max-w-md mx-auto [&>input]:mb-2">
            <label htmlFor="nl-email" className="text-left text-sm font-medium">Email</label>
            <input
              id="nl-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                if (state === 'error') setState('idle')
              }}
              placeholder="you@example.com"
              autoComplete="email"
              required
              aria-label="Your email address"
              className="h-12 rounded-md border border-control bg-card px-4 text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
            />
            <label htmlFor="nl-phone" className="-mb-2 text-left text-sm font-medium">
              Phone <span className="font-normal text-muted-foreground">(optional, for text alerts)</span>
            </label>
            <input
              id="nl-phone"
              type="tel"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value)
                if (!e.target.value.replace(/\D/g, '').length || !phoneReady) setSmsOptIn(false)
              }}
              placeholder="(555) 123-4567"
              autoComplete="tel"
              aria-label="Phone number (optional)"
              className="h-12 rounded-md border border-control bg-card px-4 text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
            />

            {/* SMS opt-in — only shown once a valid phone is entered */}
            {phoneReady && (
              <label className="flex items-start gap-3 text-left cursor-pointer">
                <input
                  type="checkbox"
                  checked={smsOptIn}
                  onChange={(e) => setSmsOptIn(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[var(--color-primary)] shrink-0"
                  aria-label="Opt in to SMS marketing"
                />
                <span className="text-[11px] text-muted-foreground leading-relaxed text-pretty">
                  Yes, text me drop alerts &amp; restocks from Hubs &amp; Babydoll. By checking this
                  box I agree to receive recurring automated marketing texts at the number above.
                  Msg &amp; data rates may apply. Consent is not a condition of purchase. Text{' '}
                  <strong>STOP</strong> to cancel, <strong>HELP</strong> for help. Message frequency
                  varies.
                </span>
              </label>
            )}

            <button
              type="submit"
              disabled={state === 'loading'}
              className="h-12 rounded-md bg-foreground px-7 text-sm font-semibold text-background hover:opacity-90 active:scale-[0.98] disabled:opacity-60"
            >
              {state === 'loading' ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : 'Join the list'}
            </button>
          </form>
        )}
        {state === 'error' && (
          <p className="text-sm text-destructive mt-3" role="alert">Please enter a valid email and try again.</p>
        )}
      </div>
    </section>
  )
}
