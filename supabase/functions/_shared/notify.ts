// Owner email alerts through Resend. Off until RESEND_API_KEY and NOTIFY_EMAIL
// are set; never throws, so a mail problem can't fail an order.

export async function emailOwner(subject: string, html: string, text: string): Promise<void> {
  const key = Deno.env.get('RESEND_API_KEY')
  const to = Deno.env.get('NOTIFY_EMAIL')
  if (!key || !to) return
  const from = Deno.env.get('NOTIFY_FROM') || 'Hubs & Babydoll <onboarding@resend.dev>'
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: to.split(',').map((s) => s.trim()).filter(Boolean), subject: subject.slice(0, 200), html, text }),
    })
    if (!res.ok) console.error('Resend failed', res.status, (await res.text()).slice(0, 300))
  } catch (e) {
    console.error('Resend error', e)
  }
}
