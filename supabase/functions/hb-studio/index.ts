// hb-studio: the /studio content pipeline (upload, edit, schedule, post).
// Request:  POST { password, action, ...fields }
// Response: JSON, or { error } with a 4xx/5xx status.

import { HttpError, json, serve, str, type Body } from '../_shared/http.ts'
import { db } from '../_shared/db.ts'
import { authenticate, requireRole, type Role } from '../_shared/auth.ts'

const BUCKET = 'studio-uploads'
const SIGNED_SECONDS = 60 * 60

const STUDIO: Role[] = ['owner', 'manager', 'helper', 'editor', 'script_writer']
const MANAGERS: Role[] = ['owner', 'manager', 'helper']
const EDITING: Role[] = ['owner', 'manager', 'helper', 'editor']

const STATUSES = ['new', 'editing', 'ready', 'scheduled', 'posted'] as const
type Stage = (typeof STATUSES)[number]
const PLATFORMS = ['TikTok', 'Instagram']

/** File extensions we accept, and the content type stored for each. */
const EXT_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
}
const MAX_BYTES = 524_288_000

const PATH_RE = /^uploads\/\d{4}-\d{2}\/[0-9a-f-]{36}\.(mp4|mov|webm|jpg|jpeg|png|webp)$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const ITEM_COLUMNS =
  'id, created_at, title, caption, client_notes, editor_notes, manager_notes, platforms, status, file_path, ' +
  'edited_file_path, content_type, size_bytes, uploaded_by, updated_by, scheduled_at, posted_at, batch'

type ItemRow = {
  id: string
  created_at: string
  title: string
  caption: string
  client_notes: string
  editor_notes: string
  manager_notes: string
  platforms: string[] | null
  status: Stage
  file_path: string
  edited_file_path: string | null
  content_type: string
  size_bytes: number
  uploaded_by: string
  updated_by: string
  scheduled_at: string | null
  posted_at: string | null
  batch: string
}

function uuid(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!UUID_RE.test(s)) throw new HttpError(400, 'That item could not be found.')
  return s.toLowerCase()
}

function filePath(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!PATH_RE.test(s)) throw new HttpError(400, 'That upload didn’t go through. Please try again.')
  return s
}

function isoDate(v: unknown, what: string): string {
  const s = typeof v === 'string' ? v.trim() : ''
  const d = s && s.length <= 40 ? new Date(s) : null
  if (!d || Number.isNaN(d.getTime())) throw new HttpError(400, `Pick a valid ${what}.`)
  return d.toISOString()
}

/** Signed links for every stored file, in one round trip. */
async function signAll(paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = [...new Set(paths.filter(Boolean))]
  if (unique.length === 0) return out
  const { data, error } = await db().storage.from(BUCKET).createSignedUrls(unique, SIGNED_SECONDS)
  if (error) throw error
  for (const r of data ?? []) {
    if (r.path && r.signedUrl && !r.error) out.set(r.path, r.signedUrl)
  }
  return out
}

/** Remove stored files; failures are logged, never shown. */
async function removeFiles(paths: (string | null | undefined)[]) {
  const list = paths.filter((p): p is string => !!p && PATH_RE.test(p))
  if (list.length === 0) return
  try {
    const { error } = await db().storage.from(BUCKET).remove(list)
    if (error) console.error('studio file cleanup failed', error)
  } catch (e) {
    console.error('studio file cleanup failed', e)
  }
}

async function findItem(id: string): Promise<Pick<ItemRow, 'id' | 'status' | 'file_path' | 'edited_file_path'>> {
  const { data, error } = await db()
    .from('hb_studio_items')
    .select('id, status, file_path, edited_file_path')
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(404, 'That item could not be found. It may have been deleted.')
  return data
}

serve(async (req: Request, body: Body) => {
  const { user, session } = await authenticate(req, body)
  requireRole(user, STUDIO)
  const sb = db()
  const action = str(body.action, 40)

  switch (action) {
    case 'list': {
      const { data, error } = await sb
        .from('hb_studio_items')
        .select(ITEM_COLUMNS)
        .order('created_at', { ascending: false })
        .limit(300)
      if (error) throw error
      const rows = (data ?? []) as unknown as ItemRow[]
      const urls = await signAll(rows.flatMap((r) => [r.file_path, r.edited_file_path ?? '']))
      const content = rows.map(({ file_path, edited_file_path, ...r }) => ({
        ...r,
        platforms: r.platforms ?? [],
        size_bytes: Number(r.size_bytes) || 0,
        file_url: urls.get(file_path) ?? '',
        edited_file_url: edited_file_path ? urls.get(edited_file_path) ?? '' : '',
      }))
      const out: Record<string, unknown> = { content, user: { name: user.name, role: user.role } }
      if (session) out.session = session
      return json(out)
    }

    case 'upload_url': {
      const name = str(body.filename, 300).toLowerCase()
      const dot = name.lastIndexOf('.')
      const ext = dot >= 0 ? name.slice(dot + 1) : ''
      if (!Object.hasOwn(EXT_TYPES, ext)) {
        throw new HttpError(400, 'Upload an MP4, MOV or WebM video, or a JPG, PNG or WebP photo.')
      }
      const month = new Date().toISOString().slice(0, 7)
      const path = `uploads/${month}/${crypto.randomUUID()}.${ext}`
      const { data, error } = await sb.storage.from(BUCKET).createSignedUploadUrl(path)
      if (error) throw error
      return json({ uploadUrl: data.signedUrl, path })
    }

    case 'save': {
      const c = body.content && typeof body.content === 'object' ? body.content : {}
      const path = filePath(c.file_path)
      const ext = path.slice(path.lastIndexOf('.') + 1)
      const platforms = Array.isArray(c.platforms)
        ? [...new Set(c.platforms.filter((p: unknown): p is string => typeof p === 'string' && PLATFORMS.includes(p)))]
        : []
      const size = Number(c.size_bytes)
      const { data, error } = await sb
        .from('hb_studio_items')
        .insert({
          file_path: path,
          title: str(c.title, 200),
          caption: str(c.caption, 2200),
          client_notes: str(c.client_notes, 2000),
          platforms,
          // Stored from the checked extension, not the browser's claim.
          content_type: EXT_TYPES[ext],
          size_bytes: Number.isFinite(size) ? Math.min(MAX_BYTES, Math.max(0, Math.trunc(size))) : 0,
          status: 'new',
          uploaded_by: user.name,
          updated_by: user.name,
        })
        .select('id, created_at, title, caption, client_notes, platforms, status, content_type, size_bytes, uploaded_by')
        .single()
      if (error) {
        if ((error as { code?: string }).code === '23505') throw new HttpError(409, 'That upload was already saved.')
        throw error
      }
      return json({ item: data })
    }

    case 'update': {
      const id = uuid(body.id)
      const isEditor = user.role === 'editor'
      const canManage = MANAGERS.includes(user.role)
      const patch: Record<string, unknown> = {}

      if (body.status !== undefined) {
        if (!STATUSES.includes(body.status)) throw new HttpError(400, 'Pick a valid stage.')
        patch.status = body.status
        patch.posted_at = body.status === 'posted' ? new Date().toISOString() : null
      }
      const others = ['scheduled_at', 'manager_notes', 'caption', 'title'].filter((k) => body[k] !== undefined)
      if (isEditor && others.length) throw new HttpError(403, 'Editors can only change the stage.')
      if (!canManage && (body.scheduled_at !== undefined || body.manager_notes !== undefined)) {
        throw new HttpError(403, 'Your login doesn’t have access to that.')
      }
      if (body.scheduled_at !== undefined) {
        patch.scheduled_at = body.scheduled_at === null || body.scheduled_at === ''
          ? null
          : isoDate(body.scheduled_at, 'date and time')
      }
      if (body.manager_notes !== undefined) patch.manager_notes = str(body.manager_notes, 2000)
      if (body.caption !== undefined) patch.caption = str(body.caption, 2200)
      if (body.title !== undefined) patch.title = str(body.title, 200)
      if (Object.keys(patch).length === 0) throw new HttpError(400, 'Nothing to change.')

      const current = await findItem(id)
      // Keep the original posted time if it was already posted.
      if (patch.status === 'posted' && current.status === 'posted') delete patch.posted_at
      patch.updated_by = user.name
      const { error } = await sb.from('hb_studio_items').update(patch).eq('id', id)
      if (error) throw error
      return json({ ok: true })
    }

    case 'attach_edit': {
      requireRole(user, EDITING)
      const id = uuid(body.id)
      const path = filePath(body.file_path)
      const current = await findItem(id)
      if (path === current.file_path) throw new HttpError(400, 'Upload the edited cut as a new file.')
      const { error } = await sb
        .from('hb_studio_items')
        .update({
          edited_file_path: path,
          editor_notes: str(body.editor_notes, 2000),
          status: 'ready',
          posted_at: null,
          updated_by: user.name,
        })
        .eq('id', id)
      if (error) throw error
      if (current.edited_file_path && current.edited_file_path !== path) await removeFiles([current.edited_file_path])
      return json({ ok: true })
    }

    case 'delete': {
      requireRole(user, MANAGERS)
      const id = uuid(body.id)
      const current = await findItem(id)
      const { error } = await sb.from('hb_studio_items').delete().eq('id', id)
      if (error) throw error
      await removeFiles([current.file_path, current.edited_file_path])
      return json({ ok: true })
    }

    case 'auto_schedule': {
      requireRole(user, MANAGERS)
      if (!Array.isArray(body.ids) || body.ids.length === 0) throw new HttpError(400, 'Tick the items to schedule first.')
      if (body.ids.length > 50) throw new HttpError(400, 'Schedule 50 items or fewer at a time.')
      const ids: string[] = [...new Set<string>(body.ids.map(uuid))]
      const start = new Date(isoDate(body.start, 'start date and time')).getTime()
      const gap = Number(body.gap_hours)
      if (!Number.isFinite(gap) || gap < 1 || gap > 168) throw new HttpError(400, 'Space posts 1 to 168 hours apart.')
      const batch = str(body.batch, 80)

      const { data: found, error: findErr } = await sb.from('hb_studio_items').select('id').in('id', ids)
      if (findErr) throw findErr
      if ((found ?? []).length !== ids.length) {
        throw new HttpError(404, 'Some of those items no longer exist. Refresh and try again.')
      }

      const scheduled: { id: string; scheduled_at: string }[] = []
      for (let i = 0; i < ids.length; i++) {
        const at = new Date(start + i * gap * 3600 * 1000).toISOString()
        const { error } = await sb
          .from('hb_studio_items')
          .update({ scheduled_at: at, status: 'scheduled', posted_at: null, batch, updated_by: user.name })
          .eq('id', ids[i])
        if (error) throw error
        scheduled.push({ id: ids[i], scheduled_at: at })
      }
      return json({ scheduled })
    }

    default:
      throw new HttpError(400, 'Unknown action.')
  }
})
