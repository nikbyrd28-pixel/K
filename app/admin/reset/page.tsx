'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'

const input =
  'h-12 rounded-md border border-control bg-card px-4 text-base focus:border-foreground focus:outline-none'

/** Opened from the reset email. The token rides in the #hash so it never hits server logs. */
export default function ResetPasswordPage() {
  const router = useRouter()
  const [token, setToken] = useState<string | null>(null)
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    const t = new URLSearchParams(window.location.hash.slice(1)).get('token') || ''
    setToken(t)
    // Take the token out of the address bar and history.
    if (t) window.history.replaceState(null, '', '/admin/reset')
  }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr(null)
    if (next.length < 12) return setErr('Use at least 12 characters.')
    if (next !== confirm) return setErr('The two passwords don’t match.')
    setBusy(true)
    try {
      const res = await fetch('/api/admin/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, next }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Couldn’t reset your password.')
      router.replace('/admin')
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Couldn’t reset your password.')
      setBusy(false)
    }
  }

  return (
    <section className="mx-auto max-w-sm px-4 py-20">
      <h1 className="mb-2 text-4xl">New password</h1>
      {token === null ? null : !token ? (
        <p className="mb-8 text-muted-foreground">
          This page needs the link from your reset email. Ask for a new one from the{' '}
          <Link href="/admin" className="underline underline-offset-4">
            sign-in page
          </Link>
          .
        </p>
      ) : (
        <>
          <p className="mb-8 text-muted-foreground">Choose a new password for your shop dashboard.</p>
          <form onSubmit={submit} className="flex flex-col gap-3">
            <label htmlFor="new" className="text-sm font-medium">
              New password <span className="font-normal text-muted-foreground">(12+ characters)</span>
            </label>
            <input id="new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={input} />
            <label htmlFor="again" className="text-sm font-medium">
              New password again
            </label>
            <input id="again" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={input} />
            {err && (
              <p className="text-sm text-destructive" role="alert">
                {err}
              </p>
            )}
            <button
              type="submit"
              disabled={busy || !next || !confirm}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-md bg-foreground text-sm font-semibold text-background disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save and sign in
            </button>
          </form>
        </>
      )}
    </section>
  )
}
