import { NextResponse } from 'next/server'
import { COOKIE } from '@/lib/server/admin-auth'

export async function POST() {
  const res = NextResponse.json({ ok: true })
  res.cookies.set({ name: COOKIE, value: '', path: '/', maxAge: 0, httpOnly: true, secure: true, sameSite: 'strict' })
  return res
}
