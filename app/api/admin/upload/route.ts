import { NextResponse } from 'next/server'
import { put } from '@vercel/blob'
import { isAdmin, sameOrigin } from '@/lib/server/admin-auth'
import { storageConfigured } from '@/lib/server/store'

const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const MAX = 4 * 1024 * 1024

/** Upload one product photo. Returns its public URL. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 })
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 })
  if (!storageConfigured()) return NextResponse.json({ error: 'Photo uploads aren’t set up yet.' }, { status: 503 })
  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a photo first.' }, { status: 400 })
  const ext = TYPES[file.type]
  if (!ext) return NextResponse.json({ error: 'Please use a JPG, PNG, or WebP photo.' }, { status: 400 })
  if (file.size > MAX) return NextResponse.json({ error: 'That photo is over 4 MB. Try a smaller one.' }, { status: 400 })
  // Check the file really is that kind of image, not just named like one.
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const isJpg = head[0] === 0xff && head[1] === 0xd8
  const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47
  const isWebp = head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50
  if (!({ jpg: isJpg, png: isPng, webp: isWebp } as Record<string, boolean>)[ext]) {
    return NextResponse.json({ error: 'That file isn’t a valid photo.' }, { status: 400 })
  }
  try {
    const blob = await put(`products/photo.${ext}`, file, { access: 'public', addRandomSuffix: true, contentType: file.type })
    return NextResponse.json({ url: blob.url })
  } catch (e) {
    console.error('upload failed', e)
    return NextResponse.json({ error: 'Upload failed. Please try again.' }, { status: 502 })
  }
}
