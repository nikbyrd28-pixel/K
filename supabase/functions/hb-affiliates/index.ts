// hb-affiliates: the Affiliates tab of the /admin dashboard.
// Request:  POST { password, action, ...fields }
// Response: JSON, or { error } with a 4xx/5xx status.

import { HttpError, isEmail, json, money, serve, str, type Body } from '../_shared/http.ts'
import { CLIENT, db, likeEscape } from '../_shared/db.ts'
import { authenticate, requireRole } from '../_shared/auth.ts'

const STATUSES = ['active', 'paused', 'removed']
const COUNTED_STATUSES = ['packed', 'shipped', 'delivered', 'pickup_ready']
const DEFAULT_COMMISSION = 15
const MAX_ROWS = 10000

type AffiliateRow = {
  email: string
  name: string
  social: string
  audience: string
  notes: string
  status: string
  commission_rate: number | string
  cashapp: string
  venmo: string
  paypal: string
  created_at: string
}
type DiscountRow = { code: string; active: boolean; used_count: number; affiliate_email: string; created_at: string }
type OrderRow = {
  id: number
  created_at: string
  name: string | null
  total: number | string | null
  subtotal: number | string | null
  discount: number | string | null
  status: string
  payment_status: string
  code: string
}

const lc = (v: unknown) => String(v ?? '').trim().toLowerCase()
const num = (v: unknown) => Number(v) || 0

async function listReps() {
  const sb = db()
  const [aff, disc, ord, pay] = await Promise.all([
    sb
      .from('hb_affiliates')
      .select('email, name, social, audience, notes, status, commission_rate, cashapp, venmo, paypal, created_at')
      .limit(MAX_ROWS),
    sb
      .from('hb_discounts')
      .select('code, active, used_count, affiliate_email, created_at')
      .not('affiliate_email', 'is', null)
      .limit(MAX_ROWS),
    sb
      .from('client_leads')
      .select('id, created_at, name, total, subtotal, discount, status, payment_status, code')
      .eq('client', CLIENT)
      .eq('kind', 'order')
      .not('code', 'is', null)
      .neq('status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(MAX_ROWS),
    sb.from('hb_affiliate_payouts').select('email, amount').limit(MAX_ROWS),
  ])
  for (const r of [aff, disc, ord, pay]) if (r.error) throw r.error

  // Each rep's code: the newest discount row carrying their email.
  const codeByEmail = new Map<string, DiscountRow>()
  for (const d of (disc.data ?? []) as DiscountRow[]) {
    const e = lc(d.affiliate_email)
    if (!e) continue
    const prev = codeByEmail.get(e)
    if (!prev || String(d.created_at) > String(prev.created_at)) codeByEmail.set(e, d)
  }

  // Counted orders grouped by code (already newest first).
  const ordersByCode = new Map<string, OrderRow[]>()
  for (const o of (ord.data ?? []) as OrderRow[]) {
    if (o.status === 'cancelled') continue
    if (o.payment_status !== 'paid' && !COUNTED_STATUSES.includes(o.status)) continue
    const k = String(o.code).trim().toUpperCase()
    if (!k) continue
    const list = ordersByCode.get(k) ?? []
    list.push(o)
    ordersByCode.set(k, list)
  }

  const paidByEmail = new Map<string, number>()
  for (const p of pay.data ?? []) {
    const e = lc(p.email)
    paidByEmail.set(e, (paidByEmail.get(e) ?? 0) + num(p.amount))
  }

  const registered = (aff.data ?? []) as AffiliateRow[]
  const known = new Set(registered.map((a) => lc(a.email)))
  const rows: (Omit<AffiliateRow, 'created_at'> & { unregistered: boolean; created_at: string | null })[] = registered.map((a) => ({
    ...a,
    unregistered: false,
  }))
  for (const e of codeByEmail.keys()) {
    if (known.has(e)) continue
    rows.push({
      email: e,
      name: '',
      social: '',
      audience: '',
      notes: '',
      status: 'active',
      commission_rate: DEFAULT_COMMISSION,
      cashapp: '',
      venmo: '',
      paypal: '',
      created_at: null,
      unregistered: true,
    })
  }

  const affiliates = rows.map((a) => {
    const email = lc(a.email)
    const d = codeByEmail.get(email)
    const code = d ? String(d.code).toUpperCase() : ''
    const orders = code ? ordersByCode.get(code) ?? [] : []
    const rate = num(a.commission_rate)
    const revenue = money(orders.reduce((s, o) => s + num(o.subtotal) - num(o.discount), 0))
    const earned = money((revenue * rate) / 100)
    const paid = money(paidByEmail.get(email) ?? 0)
    return {
      email,
      name: a.name ?? '',
      social: a.social ?? '',
      audience: a.audience ?? '',
      notes: a.notes ?? '',
      status: a.status,
      commission_rate: rate,
      cashapp: a.cashapp ?? '',
      venmo: a.venmo ?? '',
      paypal: a.paypal ?? '',
      created_at: a.created_at ?? null,
      unregistered: a.unregistered,
      code,
      codeActive: d ? !!d.active : false,
      redemptions: d ? num(d.used_count) : 0,
      orderCount: orders.length,
      revenue,
      earned,
      paid,
      owed: money(Math.max(0, earned - paid)),
      lastOrderAt: orders[0]?.created_at ?? null,
      orders: orders.slice(0, 20).map((o) => ({
        id: o.id,
        created_at: o.created_at,
        name: o.name ?? '',
        total: money(num(o.total)),
        status: o.status,
      })),
    }
  })
  affiliates.sort((x, y) => y.revenue - x.revenue || x.email.localeCompare(y.email))

  const summary = {
    reps: affiliates.length,
    active: affiliates.filter((a) => a.status === 'active').length,
    selling: affiliates.filter((a) => a.orderCount > 0).length,
    revenue: money(affiliates.reduce((s, a) => s + a.revenue, 0)),
    earned: money(affiliates.reduce((s, a) => s + a.earned, 0)),
    owed: money(affiliates.reduce((s, a) => s + a.owed, 0)),
  }
  return { affiliates, summary }
}

/** True when the email belongs to a rep (registered or holding a code). */
async function isKnownRep(email: string): Promise<boolean> {
  const sb = db()
  const [a, d] = await Promise.all([
    sb.from('hb_affiliates').select('email').eq('email', email).maybeSingle(),
    sb.from('hb_discounts').select('code').ilike('affiliate_email', likeEscape(email)).limit(1),
  ])
  if (a.error) throw a.error
  if (d.error) throw d.error
  return !!a.data || (d.data ?? []).length > 0
}

serve(async (req: Request, body: Body) => {
  const { user, session } = await authenticate(req, body)
  requireRole(user, ['owner', 'manager'])
  const sb = db()
  const action = str(body.action, 40)
  const withSession = (o: Record<string, unknown>) => (session ? { ...o, session } : o)

  switch (action) {
    case 'list':
      return json(withSession(await listReps()))

    case 'save': {
      const a = body.affiliate && typeof body.affiliate === 'object' ? body.affiliate : {}
      const email = lc(str(a.email, 254))
      if (!isEmail(email)) throw new HttpError(400, 'Enter a valid email address.')
      const status = str(a.status, 20) || 'active'
      if (!STATUSES.includes(status)) throw new HttpError(400, 'Pick active, paused or removed.')
      const rate = a.commission_rate === undefined || a.commission_rate === '' ? DEFAULT_COMMISSION : Number(a.commission_rate)
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new HttpError(400, 'Commission must be between 0 and 100%.')

      const { data: prev, error: prevErr } = await sb
        .from('hb_affiliates')
        .select('status')
        .eq('email', email)
        .maybeSingle()
      if (prevErr) throw prevErr

      // `code` is ignored on purpose: codes are created and renamed elsewhere.
      const { error } = await sb.from('hb_affiliates').upsert(
        {
          email,
          name: str(a.name, 120),
          social: str(a.social, 300),
          audience: str(a.audience, 500),
          notes: str(a.notes, 2000),
          status,
          commission_rate: Math.round(rate * 100) / 100,
          cashapp: str(a.cashapp, 100),
          venmo: str(a.venmo, 100),
          paypal: str(a.paypal, 254),
        },
        { onConflict: 'email' },
      )
      if (error) throw error

      if (!prev || prev.status !== status) {
        const { error: dErr } = await sb
          .from('hb_discounts')
          .update({ active: status === 'active', updated_by: user.name })
          .ilike('affiliate_email', likeEscape(email))
        if (dErr) throw dErr
      }
      return json(withSession({ ok: true }))
    }

    case 'payout': {
      const email = lc(str(body.email, 254))
      if (!isEmail(email)) throw new HttpError(400, 'Enter a valid email address.')
      const amount = Number(body.amount)
      if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) {
        throw new HttpError(400, 'Enter an amount between $0.01 and $10,000.')
      }
      const rounded = money(amount)
      if (rounded <= 0) throw new HttpError(400, 'Enter an amount between $0.01 and $10,000.')
      if (!(await isKnownRep(email))) throw new HttpError(404, 'That affiliate could not be found.')
      const { error } = await sb
        .from('hb_affiliate_payouts')
        .insert({ email, amount: rounded, note: str(body.note, 500), paid_by: user.name })
      if (error) throw error
      return json(withSession({ ok: true }))
    }

    default:
      throw new HttpError(400, 'Unknown action.')
  }
})
