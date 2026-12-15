'use client'
import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'

import { SUPA_URL, SUPA_KEY as SUPA_ANON } from '@/lib/supabase'

export function AnalyticsTracker() {
  const pathname = usePathname()
  const sidRef = useRef<string | null>(null)

  useEffect(() => {
    if (pathname.startsWith('/admin')) return

    if (!sidRef.current) {
      let sid = sessionStorage.getItem('hb_sid')
      if (!sid) {
        sid = crypto.randomUUID()
        sessionStorage.setItem('hb_sid', sid)
      }
      sidRef.current = sid
    }

    let referrer: string | null = null
    try {
      if (document.referrer) referrer = new URL(document.referrer).hostname
    } catch {}

    fetch(`${SUPA_URL}/rest/v1/hb_pageviews`, {
      method: 'POST',
      headers: {
        apikey: SUPA_ANON,
        Authorization: `Bearer ${SUPA_ANON}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ page: pathname, referrer, session_id: sidRef.current }),
    }).catch(() => {})
  }, [pathname])

  return null
}
