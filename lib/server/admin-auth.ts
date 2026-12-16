import 'server-only'
import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { del, list, put } from '@vercel/blob'

/**
 * Owner sign-in for /admin.
 *
 *   ADMIN_PASSWORD         starting password (Vercel env, 10+ characters)
 *   BLOB_READ_WRITE_TOKEN  needed to let the owner change or reset her
 *                          password from the site (also keys the stored hash)
 *
 * Password changes made on the site are saved as a salted scrypt hash in Blob
 * storage under an unguessable file name, keyed with a server-only secret.
 * Editing ADMIN_PASSWORD in Vercel always wins: it overrides any password set
 * on the site, so Nik can never be locked out.
 *
 * Sessions are an httpOnly, SameSite=Strict cookie holding an expiry signed
 * with a key tied to the current password, so any password change signs
 * everyone out. Reset links are signed the same way, expire in 30 minutes,
 * and stop working once the password changes, so each works only once.
 */

export const COOKIE = 'hb_admin'
const SESSION_MS = 12 * 60 * 60 * 1000
const RESET_MS = 30 * 60 * 1000
export const MIN_LENGTH = 12
const PREFIX = 'admin/credential-'

const rawScrypt = promisify(scryptCb) as (pw: Buffer, salt: Buffer, len: number) => Promise<Buffer>
// Keyed with a server-only secret, so the stored hash is useless on its own.
const scrypt = (pw: string, salt: Buffer, len: number) => rawScrypt(hmac(pepper(), `pw:${pw}`), salt, len)

const envPassword = () => {
  const p = process.env.ADMIN_PASSWORD || ''
  return p.length >= 10 ? p : ''
}
const pepper = () => process.env.BLOB_READ_WRITE_TOKEN || ''
export const canChangeOnSite = () => Boolean(pepper())

const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest()
const sameBytes = (a: string | Buffer, b: string | Buffer) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

// Ties a saved password to the ADMIN_PASSWORD it was set under.
const envMark = () => hmac(pepper(), `env:${envPassword()}`).toString('base64url')

type Credential = { salt: string; hash: string; envMark: string; changedAt: string }

let cache: { at: number; cred: Credential | null } | null = null

/** Every credential file (list() pages by name, so walk every page). */
async function listAll() {
  const out: { url: string; uploadedAt: Date }[] = []
  let cursor: string | undefined
  for (let i = 0; i < 20; i++) {
    const page = await list({ prefix: PREFIX, limit: 100, cursor })
    out.push(...page.blobs)
    if (!page.hasMore || !page.cursor) break
    cursor = page.cursor
  }
  return out
}

async function readCredential(): Promise<Credential | null> {
  if (!pepper()) return null
  if (cache && Date.now() - cache.at < 10_000) return cache.cred
  const blobs = await listAll()
  const newest = blobs.sort((a, b) => +new Date(b.uploadedAt) - +new Date(a.uploadedAt))[0]
  let cred: Credential | null = null
  if (newest) {
    const res = await fetch(newest.url, { cache: 'no-store', signal: AbortSignal.timeout(8000) })
    if (!res.ok) throw new Error(`credential read ${res.status}`)
    const c = (await res.json()) as Credential
    if (!c || typeof c.salt !== 'string' || typeof c.hash !== 'string' || typeof c.envMark !== 'string') {
      throw new Error('credential file malformed')
    }
    if (c.envMark === envMark()) cred = c
  }
  cache = { at: Date.now(), cred }
  return cred
}

/** Which password is in force right now, as an opaque version string. */
async function current(): Promise<{ kind: 'site'; cred: Credential } | { kind: 'env'; pw: string } | null> {
  let cred: Credential | null = null
  try {
    cred = await readCredential()
  } catch (e) {
    // Fail closed: never fall back to the older Vercel password on a hiccup.
    console.error('readCredential failed', e)
    lastError = Date.now()
    return null
  }
  lastError = 0
  if (cred) return { kind: 'site', cred }
  const pw = envPassword()
  return pw ? { kind: 'env', pw } : null
}

const version = (c: NonNullable<Awaited<ReturnType<typeof current>>>) =>
  c.kind === 'site' ? `site:${c.cred.salt}:${c.cred.hash}` : `env:${c.pw}`

const signingKey = (v: string, purpose: string) => hmac(`hb-admin:${purpose}:${pepper()}`, v)

let lastError = 0
/** True right after storage couldn't be read, so callers can say "try again". */
export const authTemporarilyDown = () => Date.now() - lastError < 5_000

export async function adminConfigured() {
  return Boolean(await current())
}

export async function checkPassword(attempt: unknown) {
  if (typeof attempt !== 'string' || !attempt || attempt.length > 200) return false
  const c = await current()
  if (!c) return false
  if (c.kind === 'env') return sameBytes(attempt, c.pw)
  const got = await scrypt(attempt, Buffer.from(c.cred.salt, 'base64url'), 32)
  return sameBytes(got, Buffer.from(c.cred.hash, 'base64url'))
}

/** Save a new password from the site. */
export async function setPassword(next: string) {
  if (!pepper()) throw new Error('storage not configured')
  const salt = randomBytes(16)
  const hash = await scrypt(next, salt, 32)
  const cred: Credential = {
    salt: salt.toString('base64url'),
    hash: hash.toString('base64url'),
    envMark: envMark(),
    changedAt: new Date().toISOString(),
  }
  const old = { blobs: await listAll().catch(() => [] as { url: string }[]) }
  await put(`${PREFIX}${randomBytes(24).toString('base64url')}.json`, JSON.stringify(cred), {
    access: 'public',
    addRandomSuffix: true,
    contentType: 'application/json',
    cacheControlMaxAge: 60,
  })
  if (old.blobs.length) await del(old.blobs.map((b) => b.url)).catch((e) => console.error('old credential cleanup', e))
  cache = { at: Date.now(), cred }
}

export function passwordProblem(next: unknown): string | null {
  if (typeof next !== 'string' || next.length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters.`
  if (next.length > 200) return 'That password is too long.'
  if (/^(.)\1+$/.test(next)) return 'Pick something harder to guess.'
  return null
}

// ---- Sessions ---------------------------------------------------------------

export async function newSessionCookie() {
  const c = await current()
  if (!c) throw new Error('not configured')
  const exp = String(Date.now() + SESSION_MS)
  const sig = signingKey(version(c), 'session').toString('base64url')
  return {
    name: COOKIE,
    value: `${exp}.${hmac(sig, exp).toString('base64url')}`,
    httpOnly: true,
    secure: true,
    sameSite: 'strict' as const,
    path: '/',
    maxAge: SESSION_MS / 1000,
  }
}

export async function isAdmin(req: Request) {
  const cookie = (req.headers.get('cookie') || '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
  const value = cookie ? decodeURIComponent(cookie.slice(COOKIE.length + 1)) : ''
  const [exp, sig] = value.split('.')
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false
  const c = await current()
  if (!c) return false
  const key = signingKey(version(c), 'session').toString('base64url')
  return sameBytes(sig, hmac(key, exp).toString('base64url'))
}

// ---- Reset links ------------------------------------------------------------

export async function newResetToken() {
  const c = await current()
  if (!c || !pepper()) return null
  const exp = String(Date.now() + RESET_MS)
  const nonce = randomBytes(12).toString('base64url')
  const sig = hmac(signingKey(version(c), 'reset'), `${exp}.${nonce}`).toString('base64url')
  return `${exp}.${nonce}.${sig}`
}

export async function checkResetToken(token: unknown) {
  if (typeof token !== 'string' || token.length > 200) return false
  const [exp, nonce, sig] = token.split('.')
  if (!exp || !nonce || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false
  const c = await current()
  if (!c || !pepper()) return false
  return sameBytes(sig, hmac(signingKey(version(c), 'reset'), `${exp}.${nonce}`).toString('base64url'))
}

/**
 * Changes must come from this site's own pages. SameSite=Strict already
 * blocks cross-site cookies; this also rejects requests from other origins.
 */
export function sameOrigin(req: Request) {
  const origin = req.headers.get('origin')
  if (!origin) return false
  try {
    return new URL(origin).host === new URL(req.url).host || new URL(origin).host === req.headers.get('host')
  } catch {
    return false
  }
}
