'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'

const input =
  'h-12 w-full rounded-md border border-control bg-card px-4 text-base focus:border-foreground focus:outline-none'

/** Settings: change the dashboard password while signed in. */
export function PasswordSettings({ enabled }: { enabled: boolean }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setMsg(null)
    if (next.length < 12) return setMsg({ ok: false, text: 'Use at least 12 characters.' })
    if (next !== confirm) return setMsg({ ok: false, text: 'The two new passwords don’t match.' })
    setBusy(true)
    try {
      const res = await fetch('/api/admin/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current, next }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Couldn’t change your password.')
      setCurrent('')
      setNext('')
      setConfirm('')
      setMsg({ ok: true, text: 'Password changed. Use the new one next time you sign in.' })
    } catch (e2) {
      setMsg({ ok: false, text: e2 instanceof Error ? e2.message : 'Couldn’t change your password.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mb-10 rounded-md border border-border bg-card p-5">
      <h2 className="mb-1 text-2xl">Password</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Change the password you use to sign in here. Forgot it? Use “Forgot password?” on the sign-in page and we’ll email
        you a reset link.
      </p>
      {!enabled ? (
        <p className="text-sm">Password changes aren’t switched on yet. Nik is setting this up.</p>
      ) : (
        <form onSubmit={save} className="grid gap-3 sm:max-w-md">
          <label className="text-sm font-medium" htmlFor="pw-current">
            Current password
          </label>
          <input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={input} />
          <label className="text-sm font-medium" htmlFor="pw-new">
            New password <span className="font-normal text-muted-foreground">(12+ characters)</span>
          </label>
          <input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={input} />
          <label className="text-sm font-medium" htmlFor="pw-confirm">
            New password again
          </label>
          <input id="pw-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={input} />
          {msg && (
            <p className={`text-sm ${msg.ok ? 'text-foreground' : 'text-destructive'}`} role={msg.ok ? 'status' : 'alert'}>
              {msg.text}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || !current || !next || !confirm}
            className="inline-flex h-12 items-center justify-center gap-2 rounded-md bg-foreground px-6 text-sm font-semibold text-background disabled:opacity-50 sm:justify-self-start"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Change password
          </button>
        </form>
      )}
    </section>
  )
}
