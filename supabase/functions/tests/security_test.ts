// Unit tests for the security-critical pure logic. Run from supabase/functions:
//   deno test --config deno.json --allow-env tests/
import { assert, assertEquals, assertFalse, assertThrows } from 'jsr:@std/assert@1'

Deno.env.set('SESSION_SECRET', 'test-secret-that-is-definitely-long-enough-123')

const auth = await import('../_shared/auth.ts')
const pricing = await import('../_shared/pricing.ts')
const square = await import('../_shared/square.ts')
const http = await import('../_shared/http.ts')

// ------------------------------------------------------------- passwords
Deno.test('password hash verifies, wrong password fails, hashes are salted', async () => {
  const h1 = await auth.hashPassword('correct horse battery')
  const h2 = await auth.hashPassword('correct horse battery')
  assert(h1.startsWith('pbkdf2$210000$'))
  assert(h1 !== h2, 'same password must hash differently (salt)')
  assert((await auth.verifyPassword('correct horse battery', h1)).ok)
  assertFalse((await auth.verifyPassword('correct horse batterY', h1)).ok)
  assertFalse((await auth.verifyPassword('anything', 'plaintext-password')).ok)
  assertFalse((await auth.verifyPassword('x', 'pbkdf2$5$AAAA$BBBB')).ok, 'absurdly low iteration counts are refused')
})

Deno.test('old, weaker hashes still verify and are flagged for rehash', async () => {
  // Build a 100k-iteration hash the way the earlier version did.
  const enc = new TextEncoder()
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', enc.encode('legacy password 1'), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256))
  const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))
  const r = await auth.verifyPassword('legacy password 1', `pbkdf2$100000$${b64(salt)}$${b64(bits)}`)
  assert(r.ok && r.rehash)
})

Deno.test('password rules', () => {
  assertThrows(() => auth.checkPasswordRules('short'))
  assertThrows(() => auth.checkPasswordRules('hbs1.looks-like-a-token'))
  assertEquals(auth.checkPasswordRules('a long enough one'), 'a long enough one')
})

// -------------------------------------------------------------- sessions
Deno.test('session token round-trips and carries id + version', async () => {
  const t = await auth.issueSession('00000000-0000-4000-8000-000000000001', 3)
  assert(t.startsWith('hbs1.'))
  const p = await auth.readSession(t)
  assertEquals(p?.sub, '00000000-0000-4000-8000-000000000001')
  assertEquals(p?.ver, 3)
})

Deno.test('tampered, re-signed or expired tokens are rejected', async () => {
  const t = await auth.issueSession('00000000-0000-4000-8000-000000000001', 1)
  const [, body, sig] = t.match(/^hbs1\.([^.]+)\.(.+)$/)!
  // Swap in a different user id but keep the old signature.
  const forgedBody = btoa(JSON.stringify({ sub: 'attacker', ver: 1, exp: 9999999999 })).replace(/=+$/, '')
  assertEquals(await auth.readSession(`hbs1.${forgedBody}.${sig}`), null)
  // Change one character in the middle of the signature.
  const mid = Math.floor(sig.length / 2)
  const flipped = sig.slice(0, mid) + (sig[mid] === 'A' ? 'B' : 'A') + sig.slice(mid + 1)
  assertEquals(await auth.readSession(`hbs1.${body}.${flipped}`), null)
  // Change only the spare bits of the last character: same bytes, different text.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  const last = alphabet.indexOf(sig[sig.length - 1])
  const twin = sig.slice(0, -1) + alphabet[last ^ 1]
  assertEquals(await auth.readSession(`hbs1.${body}.${twin}`), null)
  // Expired: issued 13 hours ago.
  const old = await auth.issueSession('00000000-0000-4000-8000-000000000001', 1, Date.now() - 13 * 3600 * 1000)
  assertEquals(await auth.readSession(old), null)
  // Junk.
  assertEquals(await auth.readSession('hbs1.'), null)
  assertEquals(await auth.readSession('hbs1.a.b.c'), null)
  assertEquals(await auth.readSession('not a token'), null)
})

Deno.test('a token signed with another secret is rejected', async () => {
  const t = await auth.issueSession('00000000-0000-4000-8000-000000000001', 1)
  Deno.env.set('SESSION_SECRET', 'a-completely-different-secret-value-0987654321')
  try {
    assertEquals(await auth.readSession(t), null)
  } finally {
    Deno.env.set('SESSION_SECRET', 'test-secret-that-is-definitely-long-enough-123')
  }
})

Deno.test('a short SESSION_SECRET refuses to issue tokens', async () => {
  Deno.env.set('SESSION_SECRET', 'too-short')
  try {
    let threw = false
    try {
      await auth.issueSession('x', 1)
    } catch {
      threw = true
    }
    assert(threw)
  } finally {
    Deno.env.set('SESSION_SECRET', 'test-secret-that-is-definitely-long-enough-123')
  }
})

// --------------------------------------------------------------- pricing
const PRODUCTS = [
  { handle: 'jasmine-gardenia-body-butter', name: 'Jasmine & Gardenia Body Butter', image: '', active: true,
    sizes: [{ size: '2 oz', price: 20 }, { size: '4 oz', price: 35 }] },
  { handle: 'jasmine-gardenia-body', name: 'Decoy with a shorter handle', image: '', active: true,
    sizes: [{ size: 'butter-2 oz', price: 1 }] },
  { handle: 'seen-lavender-box', name: 'SEEN Lavender Box', image: '', active: true, sizes: [{ size: 'Gift box', price: 40 }] },
  { handle: 'hidden-thing', name: 'Hidden', image: '', active: false, sizes: [{ size: 'One', price: 5 }] },
  { handle: 'sold-out-thing', name: 'Sold Out', image: '', active: true, sizes: [{ size: 'One', price: 5, soldOut: true }] },
  { handle: 'free-thing', name: 'Free', image: '', active: true, sizes: [{ size: 'One', price: 0 }] },
]

Deno.test('cart ids resolve to the longest matching handle', () => {
  const r = pricing.resolveCartId('hb-jasmine-gardenia-body-butter-2 oz', PRODUCTS)
  assertEquals(r?.product.handle, 'jasmine-gardenia-body-butter')
  assertEquals(r?.size, '2 oz')
  assertEquals(pricing.resolveCartId('jasmine-gardenia-body-butter-2 oz', PRODUCTS), null)
  assertEquals(pricing.resolveCartId('hb-nope-2 oz', PRODUCTS), null)
})

Deno.test('server prices come from the product list, never the browser', () => {
  const { lines, subtotal } = pricing.priceCart(
    [
      { id: 'hb-jasmine-gardenia-body-butter-4 oz', quantity: 2, price: 0.01 },
      { id: 'hb-seen-lavender-box-Gift box', quantity: 1, price: 0.01 },
      { id: 'hb-jasmine-gardenia-body-butter-4 oz', quantity: 1 },
    ],
    PRODUCTS,
  )
  assertEquals(subtotal, 145) // 3 x 35 + 40
  assertEquals(lines.length, 2, 'duplicate lines merge')
  assertEquals(lines[0].quantity, 3)
})

Deno.test('bad carts are refused', () => {
  const bad = (items: unknown) => assertThrows(() => pricing.priceCart(items, PRODUCTS))
  bad([])
  bad('nope')
  bad([{ id: 'hb-seen-lavender-box-Gift box', quantity: 0 }])
  bad([{ id: 'hb-seen-lavender-box-Gift box', quantity: -3 }])
  bad([{ id: 'hb-seen-lavender-box-Gift box', quantity: 1.5 }])
  bad([{ id: 'hb-seen-lavender-box-Gift box', quantity: 21 }])
  bad([{ id: 'hb-seen-lavender-box-Gift box', quantity: 15 }, { id: 'hb-seen-lavender-box-Gift box', quantity: 15 }])
  bad([{ id: 'hb-seen-lavender-box-Huge box', quantity: 1 }])
  bad([{ id: 'hb-hidden-thing-One', quantity: 1 }])
  bad([{ id: 'hb-sold-out-thing-One', quantity: 1 }])
  bad([{ id: 'hb-free-thing-One', quantity: 1 }])
  bad(Array.from({ length: 31 }, () => ({ id: 'hb-seen-lavender-box-Gift box', quantity: 1 })))
})

Deno.test('discount math', () => {
  const pct = pricing.discountFor({ code: 'WELCOME10', kind: 'percent', value: 10, min_subtotal: 0 }, 145)
  assert(pct.valid && pct.discount === 14.5)
  const amt = pricing.discountFor({ code: 'FIVE', kind: 'amount', value: 5, min_subtotal: 0 }, 145)
  assert(amt.valid && amt.discount === 5)
  const capped = pricing.discountFor({ code: 'HUGE', kind: 'amount', value: 500, min_subtotal: 0 }, 40)
  assert(capped.valid && capped.discount === 40, 'never more than the subtotal')
  const over = pricing.discountFor({ code: 'OVER', kind: 'percent', value: 250, min_subtotal: 0 }, 40)
  assert(over.valid && over.discount === 40, 'percent capped at 100')
  assertFalse(pricing.discountFor({ code: 'MIN', kind: 'percent', value: 10, min_subtotal: 50 }, 40).valid)
  assertFalse(pricing.discountFor({ code: 'NEG', kind: 'amount', value: -5, min_subtotal: 0 }, 40).valid)
})

Deno.test('shipping only for shipped orders', () => {
  assertEquals(pricing.shippingFor('Ship to me', 12), 12)
  assertEquals(pricing.shippingFor('Local pickup', 12), 0)
  assertEquals(pricing.shippingFor('Pick up at an event', 12), 0)
  assertEquals(pricing.shippingFor('Ship to me', -4), 12, 'bad config falls back')
})

// ----------------------------------------------------------------- square
Deno.test('Square webhook signature: valid accepted, anything else refused', async () => {
  const url = 'https://example.supabase.co/functions/v1/hb-square-webhook'
  const key = 'sq-signature-key'
  const body = JSON.stringify({ type: 'payment.updated', data: { object: { payment: { status: 'COMPLETED' } } } })
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(url + body)))))
  assert(await square.verifySquareSignature(body, sig, url, key))
  assertFalse(await square.verifySquareSignature(body + ' ', sig, url, key), 'body changed')
  assertFalse(await square.verifySquareSignature(body, sig, url + '/x', key), 'different url')
  assertFalse(await square.verifySquareSignature(body, sig, url, 'wrong-key'), 'wrong key')
  assertFalse(await square.verifySquareSignature(body, null, url, key), 'missing header')
  assertFalse(await square.verifySquareSignature(body, '!!!not base64', url, key), 'junk header')
  assertFalse(await square.verifySquareSignature(body, sig, url, ''), 'unset key refuses everything')
})

// ------------------------------------------------------------------- http
Deno.test('email HTML is escaped', () => {
  assertEquals(http.escapeHtml('<img src=x onerror=alert(1)>&"\''), '&lt;img src=x onerror=alert(1)&gt;&amp;&quot;&#39;')
})
