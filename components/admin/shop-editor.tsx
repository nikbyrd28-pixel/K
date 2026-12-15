'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Image from 'next/image'
import { ChevronDown, Loader2, Plus, Trash2, Upload, Eye, EyeOff, ArrowUp, ArrowDown, Check } from 'lucide-react'

type Size = { size: string; price: number; soldOut?: boolean; badge?: string }
type Product = {
  handle: string
  name: string
  description: string
  image: string
  image2: string
  sizes: Size[]
  sort: number
  active: boolean
  shipping_timeframe: string
}
type Settings = { shippingFlat: number; shippingNote: string }

const input =
  'w-full rounded-md border border-control bg-card px-3 h-11 text-base text-foreground focus:border-foreground focus:outline-none'
const label = 'block text-sm font-medium mb-1.5'

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70) || 'product'

export function ShopEditor({ onSignOut }: { onSignOut: () => void }) {
  const [products, setProducts] = useState<Product[]>([])
  const [settings, setSettings] = useState<Settings>({ shippingFlat: 12, shippingNote: '' })
  const [loading, setLoading] = useState(true)
  const [storageReady, setStorageReady] = useState(true)
  const [open, setOpen] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [version, setVersion] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch('/api/admin/catalog', { cache: 'no-store' })
      if (res.status === 401) return onSignOut()
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not load')
      setProducts(data.products)
      setSettings(data.settings)
      setStorageReady(data.storageReady)
      setVersion(data.version ?? null)
      setDirty(false)
    } catch {
      setLoadError('Couldn’t load your products. Check your connection and try again in a minute.')
    } finally {
      setLoading(false)
    }
  }, [onSignOut])

  useEffect(() => {
    load()
  }, [load])

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const update = (handle: string, patch: Partial<Product>) => {
    setProducts((ps) => ps.map((p) => (p.handle === handle ? { ...p, ...patch } : p)))
    setDirty(true)
    setMsg(null)
  }

  const move = (handle: string, dir: -1 | 1) => {
    setProducts((ps) => {
      const i = ps.findIndex((p) => p.handle === handle)
      const j = i + dir
      if (i < 0 || j < 0 || j >= ps.length) return ps
      const next = [...ps]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
    setDirty(true)
  }

  const addProduct = () => {
    const name = window.prompt('Name of the new product?')?.trim()
    if (!name) return
    // The web address is set once from the name and never changes, so links
    // and carts keep working even if the name is edited later.
    let handle = slug(name)
    let n = 2
    while (products.some((p) => p.handle === handle)) handle = `${slug(name)}-${n++}`
    const p: Product = {
      handle,
      name,
      description: '',
      image: '',
      image2: '',
      sizes: [{ size: 'One size', price: 0 }],
      sort: products.length,
      active: false,
      shipping_timeframe: '',
    }
    setProducts((ps) => [...ps, p])
    setOpen(handle)
    setDirty(true)
    setMsg({ ok: true, text: 'New products start hidden. Add a price and photo, turn on “Showing on site”, then save.' })
  }

  const save = async () => {
    const free = products.filter((p) => p.active && p.sizes.some((sz) => !sz.soldOut && !(sz.price > 0)))
    if (free.length) {
      setMsg({ ok: false, text: `Add a price to ${free.map((p) => p.name).join(', ')} (or mark that size sold out) before saving.` })
      return
    }
    setSaving(true)
    setMsg(null)
    try {
      const body = { products: products.map((p, i) => ({ ...p, sort: i })), settings, version }
      const res = await fetch('/api/admin/catalog', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) {
        setMsg({ ok: false, text: 'You were signed out. Sign in again, then save.' })
        return
      }
      if (!res.ok) throw new Error(data.error || 'Couldn’t save.')
      setDirty(false)
      setVersion(data.version ?? null)
      setMsg({ ok: true, text: 'Saved. Your changes are live on the site within a minute.' })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Couldn’t save.' })
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="py-16 text-center">
        <p className="mb-4 text-destructive">{loadError}</p>
        <button onClick={load} className="h-11 rounded-md border border-foreground px-5 text-sm font-semibold">
          Try again
        </button>
      </div>
    )
  }

  return (
    <div className="pb-32">
      {!storageReady && (
        <p className="mb-6 rounded-md border border-destructive/50 bg-destructive/5 p-4 text-sm">
          Saving isn’t switched on yet, so changes here won’t stick. Nik is setting this up.
        </p>
      )}

      <section className="mb-10 rounded-md border border-border bg-card p-5">
        <h2 className="mb-4 text-2xl">Shipping</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={label} htmlFor="ship-price">
              Shipping price for “Ship to me” ($)
            </label>
            <input
              id="ship-price"
              className={input}
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              step="0.01"
              value={settings.shippingFlat}
              onChange={(e) => {
                setSettings((s) => ({ ...s, shippingFlat: Number(e.target.value) }))
                setDirty(true)
              }}
            />
            <p className="mt-1 text-xs text-muted-foreground">Pickup and local delivery are always free. Use 0 for free shipping.</p>
          </div>
          <div>
            <label className={label} htmlFor="ship-note">
              Shipping note shown at checkout
            </label>
            <input
              id="ship-note"
              className={input}
              maxLength={120}
              value={settings.shippingNote}
              onChange={(e) => {
                setSettings((s) => ({ ...s, shippingNote: e.target.value }))
                setDirty(true)
              }}
            />
          </div>
        </div>
      </section>

      <div className="mb-4 flex items-end justify-between gap-4">
        <h2 className="text-2xl">Products</h2>
        <button onClick={addProduct} className="inline-flex h-11 items-center gap-1.5 rounded-md border border-control px-4 text-sm font-semibold hover:border-foreground">
          <Plus className="h-4 w-4" /> Add product
        </button>
      </div>

      <ul className="flex flex-col gap-3">
        {products.map((p, i) => (
          <ProductRow
            key={p.handle}
            product={p}
            open={open === p.handle}
            first={i === 0}
            last={i === products.length - 1}
            onToggle={() => setOpen(open === p.handle ? null : p.handle)}
            onChange={(patch) => update(p.handle, patch)}
            onMove={(d) => move(p.handle, d)}
            onDelete={() => {
              if (!window.confirm(`Remove “${p.name}” from the shop? You can add it back later.`)) return
              // Built-in products can't be deleted, only hidden; new ones are removed.
              update(p.handle, { active: false })
            }}
          />
        ))}
      </ul>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className={`text-sm ${msg ? (msg.ok ? 'text-foreground' : 'text-destructive') : 'text-muted-foreground'}`} role="status">
            {msg ? msg.text : dirty ? 'You have unsaved changes.' : 'Everything is saved.'}
          </p>
          <button
            onClick={save}
            disabled={saving || !dirty}
            className="inline-flex h-12 items-center justify-center gap-2 rounded-md bg-foreground px-8 text-sm font-semibold text-background disabled:opacity-40"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Save changes
          </button>
        </div>
      </div>
    </div>
  )
}

function ProductRow(props: {
  product: Product
  open: boolean
  first: boolean
  last: boolean
  onToggle: () => void
  onChange: (patch: Partial<Product>) => void
  onMove: (dir: -1 | 1) => void
  onDelete: () => void
}) {
  const { product: p, open, onChange } = props
  const lowest = useMemo(() => Math.min(...p.sizes.map((s) => s.price)), [p.sizes])
  const allSoldOut = p.sizes.length > 0 && p.sizes.every((s) => s.soldOut)

  return (
    <li className="rounded-md border border-border bg-card">
      <button onClick={props.onToggle} className="flex w-full items-center gap-3 p-3 text-left" aria-expanded={open}>
        <div className="relative h-14 w-14 flex-shrink-0 overflow-hidden rounded bg-muted">
          {p.image && <Image src={p.image} alt="" fill className="object-cover" sizes="56px" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{p.name}</p>
          <p className="text-sm text-muted-foreground">
            {p.sizes.length ? `from $${lowest.toFixed(2)}` : 'No sizes'}
            {!p.active && ' · Hidden'}
            {p.active && allSoldOut && ' · Sold out'}
          </p>
        </div>
        <ChevronDown className={`h-5 w-5 flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="flex flex-col gap-5 border-t border-border p-4">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => onChange({ active: !p.active })}
              className="inline-flex h-10 items-center gap-1.5 rounded-md border border-control px-3 text-sm"
            >
              {p.active ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              {p.active ? 'Showing on site' : 'Hidden from site'}
            </button>
            <button disabled={props.first} onClick={() => props.onMove(-1)} className="inline-flex h-10 items-center gap-1 rounded-md border border-control px-3 text-sm disabled:opacity-40">
              <ArrowUp className="h-4 w-4" /> Up
            </button>
            <button disabled={props.last} onClick={() => props.onMove(1)} className="inline-flex h-10 items-center gap-1 rounded-md border border-control px-3 text-sm disabled:opacity-40">
              <ArrowDown className="h-4 w-4" /> Down
            </button>
          </div>

          <div>
            <label className={label}>Name</label>
            <input
              className={input}
              maxLength={120}
              value={p.name}
              onChange={(e) => onChange({ name: e.target.value })}
            />
          </div>

          <div>
            <label className={label}>Description</label>
            <textarea
              className={`${input} h-auto min-h-32 py-2 leading-relaxed`}
              maxLength={2000}
              value={p.description}
              onChange={(e) => onChange({ description: e.target.value })}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <PhotoField label="Main photo" value={p.image} onChange={(url) => onChange({ image: url })} />
            <PhotoField label="Second photo (optional)" value={p.image2} onChange={(url) => onChange({ image2: url })} optional />
          </div>

          <div>
            <p className={label}>Sizes and prices</p>
            <div className="flex flex-col gap-3">
              {p.sizes.map((s, i) => (
                <div key={i} className="grid grid-cols-[1fr_6.5rem] gap-2 rounded-md border border-border p-3 sm:grid-cols-[1fr_7rem_auto_auto]">
                  <input
                    className={input}
                    aria-label="Size name"
                    placeholder="e.g. 4 oz"
                    maxLength={40}
                    value={s.size}
                    onChange={(e) => onChange({ sizes: p.sizes.map((x, j) => (j === i ? { ...x, size: e.target.value } : x)) })}
                  />
                  <input
                    className={input}
                    aria-label="Price in dollars"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={s.price}
                    onChange={(e) => onChange({ sizes: p.sizes.map((x, j) => (j === i ? { ...x, price: Number(e.target.value) } : x)) })}
                  />
                  <label className="inline-flex h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="h-5 w-5"
                      checked={!!s.soldOut}
                      onChange={(e) => onChange({ sizes: p.sizes.map((x, j) => (j === i ? { ...x, soldOut: e.target.checked } : x)) })}
                    />
                    Sold out
                  </label>
                  <button
                    disabled={p.sizes.length === 1}
                    onClick={() => onChange({ sizes: p.sizes.filter((_, j) => j !== i) })}
                    className="inline-flex h-11 items-center gap-1 text-sm text-muted-foreground disabled:opacity-30"
                    aria-label={`Remove size ${s.size}`}
                  >
                    <Trash2 className="h-4 w-4" /> Remove
                  </button>
                </div>
              ))}
            </div>
            {p.sizes.length < 10 && (
              <button
                onClick={() => onChange({ sizes: [...p.sizes, { size: '', price: p.sizes.at(-1)?.price ?? 0 }] })}
                className="mt-3 inline-flex h-10 items-center gap-1.5 text-sm font-semibold"
              >
                <Plus className="h-4 w-4" /> Add a size
              </button>
            )}
          </div>

          <div>
            <label className={label}>Ships in (optional)</label>
            <input
              className={input}
              maxLength={60}
              placeholder="e.g. 2-3 business days"
              value={p.shipping_timeframe}
              onChange={(e) => onChange({ shipping_timeframe: e.target.value })}
            />
          </div>

          {p.active && (
            <button onClick={props.onDelete} className="self-start text-sm text-destructive underline underline-offset-4">
              Remove from the shop
            </button>
          )}
        </div>
      )}
    </li>
  )
}

function PhotoField({ label: text, value, onChange, optional }: { label: string; value: string; onChange: (url: string) => void; optional?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const upload = async (file: File) => {
    setBusy(true)
    setErr(null)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch('/api/admin/upload', { method: 'POST', body: fd })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.url) throw new Error(data.error || 'Upload failed.')
      onChange(data.url)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Upload failed.')
    } finally {
      setBusy(false)
      if (ref.current) ref.current.value = ''
    }
  }

  return (
    <div>
      <p className={label}>{text}</p>
      <div className="flex items-center gap-3">
        <div className="relative h-20 w-20 flex-shrink-0 overflow-hidden rounded bg-muted">
          {value && <Image src={value} alt="" fill className="object-cover" sizes="80px" />}
        </div>
        <div className="flex flex-col items-start gap-1">
          <button
            type="button"
            onClick={() => ref.current?.click()}
            disabled={busy}
            className="inline-flex h-10 items-center gap-1.5 rounded-md border border-control px-3 text-sm disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} {value ? 'Change photo' : 'Add photo'}
          </button>
          {optional && value && (
            <button type="button" onClick={() => onChange('')} className="text-xs text-muted-foreground underline">
              Remove
            </button>
          )}
        </div>
        <input
          ref={ref}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
        />
      </div>
      {err && <p className="mt-1 text-xs text-destructive">{err}</p>}
    </div>
  )
}
