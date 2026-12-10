// Dashboard sign-in. The site sends { password, action, ... } and the password
// alone identifies the person, so every password must be unique.

import { HttpError, clientIp, type Body } from './http.ts'
import { db, rateCount, recordEvent } from './db.ts'

export type Role =
  | 'owner'
  | 'manager'
  | 'helper'
  | 'editor'
  | 'script_writer'
  | 'video_editor'
  | 'distributor'
  | 'analyst'

export const ROLES: Role[] = [
  'owner',
  'manager',
  'helper',
  'editor',
  'script_writer',
  'video_editor',
  'distributor',
  'analyst',
]

export type AdminUser = { id: string; name: string; role: Role; email?: string }

const ITERATIONS = 100_000
const MIN_PASSWORD = 8
const MAX_PASSWORD = 200

// Lock out an address after this many wrong passwords in the window.
const FAIL_LIMIT_PER_IP = 8
const FAIL_LIMIT_GLOBAL = 60
const FAIL_WINDOW_SECONDS = 15 * 60

const enc = new TextEncoder()
const b64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

/** Constant-time comparison of two byte arrays of the same length. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    256,
  )
  return new Uint8Array(bits)
}

/** Stored format: pbkdf2$<iterations>$<salt b64>$<hash b64> */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await pbkdf2(password, salt, ITERATIONS)
  return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(hash)}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, hash] = stored.split('$')
  if (scheme !== 'pbkdf2' || !iter || !salt || !hash) return false
  const iterations = Number(iter)
  if (!Number.isInteger(iterations) || iterations < 1000 || iterations > 1_000_000) return false
  const derived = await pbkdf2(password, unb64(salt), iterations)
  return timingSafeEqual(derived, unb64(hash))
}

/** Compare two strings without leaking where they differ (hash first, then compare). */
async function safeStringEqual(a: string, b: string): Promise<boolean> {
  const [da, dbb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ])
  return timingSafeEqual(new Uint8Array(da), new Uint8Array(dbb))
}

export function checkPasswordRules(password: unknown): string {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    throw new HttpError(400, `Use a password with at least ${MIN_PASSWORD} characters.`)
  }
  if (password.length > MAX_PASSWORD) throw new HttpError(400, 'That password is too long.')
  return password
}

/**
 * Identify the signed-in person from body.password. Throws 401 when it is
 * wrong, 429 after too many wrong tries.
 *
 * First run: when hb_admins is completely empty, the password in the
 * BOOTSTRAP_OWNER_PASSWORD secret creates the first Owner login. After that
 * row exists the secret is ignored.
 */
export async function authenticate(req: Request, body: Body): Promise<AdminUser> {
  const ip = clientIp(req)
  const password = typeof body.password === 'string' ? body.password : ''

  const [ipFails, allFails] = await Promise.all([
    rateCount('login_fail', ip, FAIL_WINDOW_SECONDS),
    rateCount('login_fail', '*', FAIL_WINDOW_SECONDS),
  ])
  if (ipFails >= FAIL_LIMIT_PER_IP || allFails >= FAIL_LIMIT_GLOBAL) {
    throw new HttpError(429, 'Too many wrong passwords. Wait about 15 minutes and try again.')
  }

  const fail = async (): Promise<never> => {
    await Promise.all([recordEvent('login_fail', ip), recordEvent('login_fail', '*')])
    throw new HttpError(401, 'That password isn’t right.')
  }

  if (!password || password.length > MAX_PASSWORD) return fail()

  const sb = db()
  const { data: admins, error } = await sb
    .from('hb_admins')
    .select('id, name, role, email, active, password_hash')
  if (error) throw error

  // Very first sign-in on a fresh project.
  if (!admins || admins.length === 0) {
    const seed = Deno.env.get('BOOTSTRAP_OWNER_PASSWORD') ?? ''
    if (seed.length >= MIN_PASSWORD && (await safeStringEqual(password, seed))) {
      const { data: created, error: insErr } = await sb
        .from('hb_admins')
        .insert({ name: 'Owner', role: 'owner', password_hash: await hashPassword(password) })
        .select('id, name, role, email')
        .single()
      if (insErr) throw insErr
      return created as AdminUser
    }
    return fail()
  }

  // Check every active login so timing does not reveal which one matched.
  const checks = await Promise.all(
    admins
      .filter((a) => a.active)
      .map(async (a) => ({ a, ok: await verifyPassword(password, a.password_hash) })),
  )
  const matches = checks.filter((c) => c.ok).map((c) => c.a)
  if (matches.length !== 1) return fail()

  const who = matches[0]
  await sb.from('hb_admins').update({ last_login_at: new Date().toISOString() }).eq('id', who.id)
  return { id: who.id, name: who.name, role: who.role as Role, email: who.email ?? undefined }
}

/** Throw 403 unless the person's role is in the list. */
export function requireRole(user: AdminUser, allowed: Role[]): void {
  if (!allowed.includes(user.role)) {
    throw new HttpError(403, 'Your login doesn’t have access to that.')
  }
}

/** True when another active login already uses this password. */
export async function passwordInUse(password: string, exceptId?: string): Promise<boolean> {
  const { data, error } = await db().from('hb_admins').select('id, password_hash, active')
  if (error) throw error
  const checks = await Promise.all(
    (data ?? [])
      .filter((a) => a.active && a.id !== exceptId)
      .map((a) => verifyPassword(password, a.password_hash)),
  )
  return checks.some(Boolean)
}
