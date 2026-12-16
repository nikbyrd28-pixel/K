'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { OwnerHub } from '@/components/owner-hub'
import { ShopEditor } from '@/components/admin/shop-editor'
import { PasswordSettings } from '@/components/admin/password-settings'

export default function AdminPage() {
  const [status, setStatus] = useState<'checking' | 'signedOut' | 'signedIn'>('checking')
  const [configured, setConfigured] = useState(true)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [canChange, setCanChange] = useState(false)
  const [canReset, setCanReset] = useState(false)
  const [forgot, setForgot] = useState<{ busy: boolean; text: string | null; ok: boolean }>({ busy: false, text: null, ok: false })

  useEffect(() => {
    fetch('/api/admin/login', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        setConfigured(d.configured)
        setCanChange(Boolean(d.canChange))
        setCanReset(Boolean(d.canReset))
        setStatus(d.signedIn ? 'signedIn' : 'signedOut')
      })
      .catch(() => setStatus('signedOut'))
  }, [])

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Couldn’t sign in.')
      setPassword('')
      setStatus('signedIn')
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Couldn’t sign in.')
    } finally {
      setBusy(false)
    }
  }

  const sendReset = async () => {
    setForgot({ busy: true, text: null, ok: false })
    try {
      const res = await fetch('/api/admin/forgot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Couldn’t send the reset email.')
      setForgot({ busy: false, ok: true, text: `Reset link sent to ${data.sentTo}. It works for 30 minutes.` })
    } catch (e2) {
      setForgot({ busy: false, ok: false, text: e2 instanceof Error ? e2.message : 'Couldn’t send the reset email.' })
    }
  }

  const signOut = useCallback(async () => {
    await fetch('/api/admin/logout', { method: 'POST' }).catch(() => {})
    setStatus('signedOut')
  }, [])

  if (status === 'checking') {
    return (
      <div className="flex justify-center py-32">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (status === 'signedOut') {
    return (
      <section className="mx-auto max-w-sm px-4 py-20">
        <h1 className="mb-2 text-4xl">Your shop</h1>
        <p className="mb-8 text-muted-foreground">Sign in to edit products, prices, and shipping.</p>
        {!configured ? (
          <p className="rounded-md border border-border bg-card p-4 text-sm">Sign-in isn’t set up yet. Nik is adding your password.</p>
        ) : (
          <form onSubmit={signIn} className="flex flex-col gap-3">
            <label htmlFor="pw" className="text-sm font-medium">
              Password
            </label>
            <input
              id="pw"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-12 rounded-md border border-control bg-card px-4 text-base focus:border-foreground focus:outline-none"
            />
            {err && (
              <p className="text-sm text-destructive" role="alert">
                {err}
              </p>
            )}
            <button
              type="submit"
              disabled={busy || !password}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-md bg-foreground text-sm font-semibold text-background disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Sign in
            </button>
            {canReset && (
              <button
                type="button"
                onClick={sendReset}
                disabled={forgot.busy || forgot.ok}
                className="mt-1 inline-flex items-center gap-2 self-start text-sm underline underline-offset-4 disabled:no-underline disabled:opacity-60"
              >
                {forgot.busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Forgot password?
              </button>
            )}
            {forgot.text && (
              <p className={`text-sm ${forgot.ok ? '' : 'text-destructive'}`} role={forgot.ok ? 'status' : 'alert'}>
                {forgot.text}
              </p>
            )}
          </form>
        )}
        <p className="mt-10 text-sm">
          <Link href="/" className="underline underline-offset-4">
            Back to the shop
          </Link>
        </p>
      </section>
    )
  }

  return (
    <section className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <div className="mb-8 flex items-center justify-between gap-4">
        <h1 className="text-4xl">Your shop</h1>
        <button onClick={signOut} className="text-sm underline underline-offset-4">
          Sign out
        </button>
      </div>
      <div className="mb-12">
        <OwnerHub />
      </div>
      <ShopEditor onSignOut={signOut} />
      <h2 className="mb-4 mt-4 text-3xl">Settings</h2>
      <PasswordSettings enabled={canChange} />
    </section>
  )
}
