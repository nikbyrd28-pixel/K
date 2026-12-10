// hb-admin: everything the /admin dashboard does.
// Request:  POST { password, action, ...fields }
//           `password` is the real password only on sign-in; after that the
//           screen sends the `session` token returned by the sign-in call.
// Response: JSON, or { error } with a 4xx/5xx status.

import { HttpError, json, money, serve, slugify, str, type Body } from '../_shared/http.ts'
import { CLIENT, db } from '../_shared/db.ts'
import {
  authenticate,
  checkPasswordRules,
  hashPassword,
  passwordInUse,
  requireRole,
  ROLES,
  type AdminUser,
  type Role,
} from '../_shared/auth.ts'

// Who may do what. Mirrors the tabs each role sees in the dashboard
// (ROLE_PERMISSIONS in app/admin/page.tsx), checked here so the server
// enforces it and not just the screen.
const ACCESS: Record<string, Role[]> = {
  orders: ['owner', 'manager', 'helper', 'analyst'],
  orderEdit: ['owner', 'manager', 'helper'],
  stats: ['owner', 'manager', 'helper', 'analyst', 'distributor'],
  customers: ['owner', 'manager', 'helper'],
  products: ['owner', 'manager', 'helper', 'script_writer', 'video_editor'],
  productDelete: ['owner', 'manager', 'helper'],
  rewards: ['owner', 'manager', 'helper'],
  team: ['owner'],
}

const STORE_TZ = Deno.env.get('STORE_TIMEZONE') || 'America/New_York'
const ORDER_COLUMNS =
  'id, created_at, name, phone, email, service, pickup, message, status, tracking_number, total, code, payment_method, payment_status, paid_at'
const ORDER_STATUSES = ['', 'packed', 'shipped', 'delivered', 'pickup_ready', 'cancelled']

const publicUser = (u: AdminUser) => ({ name: u.name, role: u.role, email: u.email })

/** Midnight at the start of today in the store's time zone. */
function startOfToday(): Date {
  const now = new Date()
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: STORE_TZ,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0) % 24
  const sinceMidnight = ((get('hour') * 60 + get('minute')) * 60 + get('second')) * 1000 + now.getMilliseconds()
  return new Date(now.getTime() - sinceMidnight)
}

type Subscriber = { id: string | number; email: string; name: string; created_at: string }

/** Newsletter signups from both places the site writes them, one row per email. */
async function loadSubscribers(): Promise<Subscriber[]> {
  const sb = db()
  const [a, b] = await Promise.all([
    sb.from('newsletter_subscribers').select('id, email, created_at').order('created_at', { ascending: true }).limit(10000),
    sb
      .from('client_leads')
      .select('id, name, email, created_at')
      .eq('client', CLIENT)
      .eq('kind', 'subscriber')
      .order('created_at', { ascending: true })
      .limit(10000),
  ])
  if (a.error) throw a.error
  if (b.error) throw b.error
  const byEmail = new Map<string, Subscriber>()
  const rows: Array<{ id: string | number; email: unknown; name?: unknown; created_at: string }> = [
    ...(a.data ?? []),
    ...(b.data ?? []),
  ]
  for (const r of rows) {
    const email = String(r.email ?? '').trim()
    if (!email) continue
    const k = email.toLowerCase()
    if (!byEmail.has(k)) {
      byEmail.set(k, { id: r.id, email, name: String(r.name ?? ''), created_at: r.created_at })
    }
  }
  return [...byEmail.values()].sort((x, y) => y.created_at.localeCompare(x.created_at))
}

function cleanSizes(input: unknown) {
  if (!Array.isArray(input)) throw new HttpError(400, 'Add at least one size and price.')
  if (input.length > 20) throw new HttpError(400, 'That’s too many sizes (20 max).')
  return input.map((s) => {
    const size = str(s?.size, 60)
    const price = Number(s?.price)
    if (!size) throw new HttpError(400, 'Every size needs a name.')
    if (!Number.isFinite(price) || price < 0 || price > 10000) {
      throw new HttpError(400, `Check the price for “${size}”.`)
    }
    const out: Record<string, unknown> = { size, price: money(price) }
    if (s?.soldOut === true) out.soldOut = true
    if (typeof s?.badge === 'string' && s.badge.trim()) out.badge = str(s.badge, 40)
    if (s?.stock !== undefined && s?.stock !== null && s?.stock !== '' && Number.isFinite(Number(s.stock))) {
      out.stock = Math.max(0, Math.trunc(Number(s.stock)))
    }
    return out
  })
}

const okImage = (v: string) => v === '' || /^(\/|https:\/\/)/.test(v)

/** Refuse to remove or demote the only active Owner. */
async function assertNotLastOwner(id: string) {
  const { data, error } = await db().from('hb_admins').select('id, role, active')
  if (error) throw error
  const owners = (data ?? []).filter((a) => a.role === 'owner' && a.active)
  if (owners.length === 1 && owners[0].id === id) {
    throw new HttpError(400, 'There has to be at least one active Owner login.')
  }
}

serve(async (req: Request, body: Body) => {
  const { user, session } = await authenticate(req, body)
  const sb = db()
  const action = str(body.action, 40)

  switch (action) {
    // ---------------------------------------------------------------- orders
    case 'orders': {
      // The sign-in screen calls this for every role, so it must succeed for
      // everyone; roles without order access just get empty lists.
      if (!ACCESS.orders.includes(user.role)) {
        return json({ user: publicUser(user), session, orders: [], subscribers: [] })
      }
      const [orders, subs] = await Promise.all([
        sb
          .from('client_leads')
          .select(ORDER_COLUMNS)
          .eq('client', CLIENT)
          .eq('kind', 'order')
          .order('created_at', { ascending: false })
          .limit(300),
        loadSubscribers(),
      ])
      if (orders.error) throw orders.error
      return json({
        user: publicUser(user),
        session,
        orders: orders.data ?? [],
        subscribers: subs.map((s) => ({ id: s.id, email: s.email })),
      })
    }

    case 'order_update': {
      requireRole(user, ACCESS.orderEdit)
      const id = Number(body.id)
      if (!Number.isInteger(id)) throw new HttpError(400, 'Which order?')
      const status = str(body.status, 20)
      if (!ORDER_STATUSES.includes(status)) throw new HttpError(400, 'That status isn’t one of the options.')
      const { error } = await sb
        .from('client_leads')
        .update({ status, tracking_number: str(body.tracking_number, 80) })
        .eq('id', id)
        .eq('client', CLIENT)
        .eq('kind', 'order')
      if (error) throw error
      return json({ ok: true })
    }

    // ----------------------------------------------------------------- stats
    case 'stats': {
      requireRole(user, ACCESS.stats)
      const orders = () => sb.from('client_leads').select('id', { count: 'exact', head: true }).eq('client', CLIENT).eq('kind', 'order')
      const week = new Date(Date.now() - 7 * 86400 * 1000).toISOString()
      const today = startOfToday().toISOString()
      const [total, weekN, todayN, done, recent, subs] = await Promise.all([
        orders(),
        orders().gte('created_at', week),
        orders().gte('created_at', today),
        orders().in('status', ['shipped', 'delivered', 'pickup_ready']),
        sb
          .from('client_leads')
          .select('id, created_at, name, service, status')
          .eq('client', CLIENT)
          .eq('kind', 'order')
          .order('created_at', { ascending: false })
          .limit(5),
        loadSubscribers(),
      ])
      for (const r of [total, weekN, todayN, done, recent]) if (r.error) throw r.error
      const shipped = await orders().in('status', ['shipped', 'delivered'])
      if (shipped.error) throw shipped.error
      const totalOrders = total.count ?? 0
      return json({
        totalOrders,
        weekOrders: weekN.count ?? 0,
        todayOrders: todayN.count ?? 0,
        subscribers: subs.length,
        pendingOrders: Math.max(0, totalOrders - (done.count ?? 0)),
        shippedOrders: shipped.count ?? 0,
        recentOrders: recent.data ?? [],
      })
    }

    case 'analytics': {
      requireRole(user, ACCESS.stats)
      const { data, error } = await sb.rpc('hb_analytics')
      if (error) throw error
      return json(data)
    }

    // ------------------------------------------------------------- customers
    case 'customers': {
      requireRole(user, ACCESS.customers)
      const [orders, subs] = await Promise.all([
        sb
          .from('client_leads')
          .select('id, created_at, name, email, phone')
          .eq('client', CLIENT)
          .eq('kind', 'order')
          .order('created_at', { ascending: false })
          .limit(5000),
        loadSubscribers(),
      ])
      if (orders.error) throw orders.error

      type C = { name: string; email: string; phone: string; orderCount: number; lastOrder: string; firstOrder: string }
      const byKey = new Map<string, C>()
      // Rows arrive newest first, so the first one seen carries the latest details.
      for (const o of orders.data ?? []) {
        const email = String(o.email ?? '').trim()
        const phone = String(o.phone ?? '').trim()
        const key = email.toLowerCase() || phone.replace(/\D/g, '') || String(o.name ?? '').toLowerCase()
        if (!key) continue
        const c = byKey.get(key)
        if (!c) {
          byKey.set(key, {
            name: String(o.name ?? ''),
            email,
            phone,
            orderCount: 1,
            lastOrder: o.created_at,
            firstOrder: o.created_at,
          })
        } else {
          c.orderCount += 1
          c.firstOrder = o.created_at
          if (!c.email && email) c.email = email
          if (!c.phone && phone) c.phone = phone
        }
      }
      const customers = [...byKey.values()].sort(
        (a, b) => b.orderCount - a.orderCount || b.lastOrder.localeCompare(a.lastOrder),
      )
      const customerEmails = new Set(customers.map((c) => c.email.toLowerCase()).filter(Boolean))
      const leads = subs
        .filter((s) => !customerEmails.has(s.email.toLowerCase()))
        .map((s) => ({ name: s.name, email: s.email, subscribedAt: s.created_at }))
      return json({ customers, leads })
    }

    // -------------------------------------------------------------- products
    case 'save': {
      requireRole(user, ACCESS.products)
      const p = body.product ?? {}
      const name = str(p.name, 200)
      if (!name) throw new HttpError(400, 'Please give the product a name first.')
      const handle = slugify(str(p.handle, 120) || name)
      if (!handle) throw new HttpError(400, 'That name can’t be turned into a web address. Use letters or numbers.')
      const image = str(p.image, 600)
      if (!okImage(image)) throw new HttpError(400, 'The photo link has to start with / or https://')

      const { data: existing, error: exErr } = await sb.from('hb_products').select('*').eq('handle', handle).maybeSingle()
      if (exErr) throw exErr

      const sortNum = Number(p.sort)
      const row: Record<string, unknown> = {
        handle,
        name,
        description: str(p.description, 4000),
        image,
        sizes: cleanSizes(p.sizes),
        sort: Number.isFinite(sortNum) ? Math.trunc(sortNum) : (existing?.sort ?? 100),
        active: p.active !== false,
        updated_by: user.name,
      }
      // Fields the dashboard does not send are kept as they were.
      if (typeof p.image2 === 'string') row.image2 = p.image2.trim() || null
      if (typeof p.shipping_timeframe === 'string') row.shipping_timeframe = p.shipping_timeframe.trim() || null

      const { data, error } = await sb.from('hb_products').upsert(row, { onConflict: 'handle' }).select().single()
      if (error) throw error
      return json({ product: data })
    }

    case 'product_update': {
      requireRole(user, ACCESS.products)
      const handle = slugify(str(body.handle, 120))
      const description = str(body.description, 4000)
      if (!handle || !description) throw new HttpError(400, 'Nothing to update.')
      const { data, error } = await sb
        .from('hb_products')
        .update({ description, updated_by: user.name })
        .eq('handle', handle)
        .select('handle')
      if (error) throw error
      if (!data || data.length === 0) {
        throw new HttpError(404, 'Save this product once in the Products tab first, then try again.')
      }
      return json({ ok: true })
    }

    case 'delete': {
      requireRole(user, ACCESS.productDelete)
      const handle = slugify(str(body.handle, 120))
      if (!handle) throw new HttpError(400, 'Which product?')
      // Hide instead of erasing: an erased row would fall back to the built-in
      // catalog on the site but could no longer be priced for checkout.
      const { data, error } = await sb
        .from('hb_products')
        .update({ active: false, updated_by: user.name })
        .eq('handle', handle)
        .select('handle')
      if (error) throw error
      if (!data || data.length === 0) throw new HttpError(404, 'That product isn’t saved yet.')
      return json({ ok: true })
    }

    case 'upload': {
      requireRole(user, ACCESS.products)
      const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.dataUrl ?? ''))
      if (!m) throw new HttpError(400, 'Use a JPG, PNG or WebP photo.')
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0))
      if (bytes.length > 6 * 1024 * 1024) throw new HttpError(400, 'That photo is too big. Try one under 6 MB.')
      const ext = m[1] === 'image/png' ? 'png' : m[1] === 'image/webp' ? 'webp' : 'jpg'
      const path = `products/${slugify(str(body.handle, 120)) || 'photo'}-${Date.now()}.${ext}`
      const { error } = await sb.storage.from('site-assets').upload(path, bytes, {
        contentType: m[1],
        cacheControl: '31536000',
        upsert: false,
      })
      if (error) throw error
      return json({ url: sb.storage.from('site-assets').getPublicUrl(path).data.publicUrl })
    }

    // --------------------------------------------------------------- rewards
    case 'discounts': {
      requireRole(user, ACCESS.rewards)
      const { data, error } = await sb
        .from('hb_discounts')
        .select('code, kind, value, active, max_uses, used_count, min_subtotal, referrer_email, note, updated_by')
        .is('affiliate_email', null)
        .order('created_at', { ascending: false })
      if (error) throw error
      return json({ codes: data ?? [] })
    }

    case 'discount_save': {
      requireRole(user, ACCESS.rewards)
      const d = body.discount ?? {}
      const code = str(d.code, 40).toUpperCase().replace(/[^A-Z0-9_-]/g, '')
      if (code.length < 2) throw new HttpError(400, 'A code needs 2 to 32 letters or numbers.')
      if (code.length > 32) throw new HttpError(400, 'A code can be 32 characters at most.')
      const kind = d.kind === 'amount' ? 'amount' : 'percent'
      const value = Number(d.value)
      if (!Number.isFinite(value) || value <= 0) throw new HttpError(400, 'Enter how much the code takes off.')
      if (kind === 'percent' && value > 100) throw new HttpError(400, 'A percent code can’t be over 100.')
      const maxUses = d.max_uses === null || d.max_uses === undefined || d.max_uses === '' ? null : Math.trunc(Number(d.max_uses))
      if (maxUses !== null && (!Number.isFinite(maxUses) || maxUses < 0)) throw new HttpError(400, 'Max uses has to be a number, or blank.')
      const minSubtotal = Math.max(0, money(Number(d.min_subtotal) || 0))
      const { error } = await sb.from('hb_discounts').upsert(
        {
          code,
          kind,
          value: money(value),
          active: d.active !== false,
          max_uses: maxUses,
          min_subtotal: minSubtotal,
          note: str(d.note, 200),
          updated_by: user.name,
        },
        { onConflict: 'code' },
      )
      if (error) throw error
      return json({ ok: true })
    }

    case 'discount_delete': {
      requireRole(user, ACCESS.rewards)
      const code = str(body.code, 40).toUpperCase()
      if (!code) throw new HttpError(400, 'Which code?')
      const { error } = await sb.from('hb_discounts').delete().eq('code', code)
      if (error) throw error
      return json({ ok: true })
    }

    // ------------------------------------------------------------------ team
    case 'admins': {
      requireRole(user, ACCESS.team)
      const { data, error } = await sb
        .from('hb_admins')
        .select('id, name, role, active')
        .order('created_at', { ascending: true })
      if (error) throw error
      return json({ admins: data ?? [] })
    }

    case 'admin_save': {
      requireRole(user, ACCESS.team)
      const a = body.admin ?? {}
      const name = str(a.name, 80)
      if (!name) throw new HttpError(400, 'Enter a name.')
      const role = str(a.role, 30) as Role
      if (!ROLES.includes(role)) throw new HttpError(400, 'Pick one of the roles.')
      const password = typeof a.password === 'string' && a.password !== '' ? a.password : null

      if (a.id) {
        const id = str(a.id, 60)
        if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, 'Which login?')
        const { data: current, error: curErr } = await sb
          .from('hb_admins')
          .select('id, role, active, session_version')
          .eq('id', id)
          .maybeSingle()
        if (curErr) throw curErr
        if (!current) throw new HttpError(404, 'That login no longer exists.')
        if (role !== 'owner') await assertNotLastOwner(id)
        const patch: Record<string, unknown> = { name, role }
        let revoke = role !== current.role
        if (typeof a.active === 'boolean') {
          if (!a.active) await assertNotLastOwner(id)
          patch.active = a.active
          if (!a.active) revoke = true
        }
        if (password) {
          revoke = true
          checkPasswordRules(password)
          if (await passwordInUse(password, id)) {
            throw new HttpError(409, 'Someone else already uses that password. Pick a different one.')
          }
          patch.password_hash = await hashPassword(password)
        }
        // Signs that person out everywhere when access or password changes.
        if (revoke) patch.session_version = current.session_version + 1
        const { data, error } = await sb.from('hb_admins').update(patch).eq('id', id).select('id, name, role, active').single()
        if (error) throw error
        return json({ admin: data })
      }

      checkPasswordRules(password)
      if (await passwordInUse(password as string)) {
        throw new HttpError(409, 'Someone else already uses that password. Pick a different one.')
      }
      const { data, error } = await sb
        .from('hb_admins')
        .insert({ name, role, password_hash: await hashPassword(password as string) })
        .select('id, name, role, active')
        .single()
      if (error) throw error
      return json({ admin: data })
    }

    case 'admin_delete': {
      requireRole(user, ACCESS.team)
      const id = str(body.id, 60)
      if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, 'Which login?')
      if (id === user.id) throw new HttpError(400, 'You can’t remove your own login.')
      await assertNotLastOwner(id)
      const { error } = await sb.from('hb_admins').delete().eq('id', id)
      if (error) throw error
      return json({ ok: true })
    }

    default:
      throw new HttpError(400, 'Unknown action.')
  }
})
