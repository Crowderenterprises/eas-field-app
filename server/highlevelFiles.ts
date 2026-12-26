import { randomUUID } from 'node:crypto'
import { BLOCKED_CALENDAR_ID } from './highlevelImport.ts'
import { highlevelSendOn } from './highlevelSync.ts'
import { splitClientName } from './pilotPdf.ts'

const API = 'https://services.leadconnectorhq.com'

export type FiledDocument = {
  fileName: string
  mediaUrl: string
  mediaId: string
  folderId: string
  customField: boolean
  noteId: string
}

export type WriteLog = { step: string; ok: boolean; detail: string }

function headers(token: string, json = true) {
  const base: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json', Version: '2021-07-28' }
  if (json) base['Content-Type'] = 'application/json'
  return base
}

export function fileFieldId(env: NodeJS.ProcessEnv = process.env) {
  return env.GHL_FILE_FIELD_ID?.trim() || env.GHL_SIGNED_PDF_FIELD_ID?.trim() || ''
}

async function readJson(response: Response) {
  return await response.json().catch(() => ({})) as Record<string, unknown>
}

async function findFolder(fetchImpl: typeof fetch, token: string, location: string, name: string, parentId?: string) {
  const url = new URL(`${API}/medias/files`)
  url.searchParams.set('altId', location)
  url.searchParams.set('altType', 'location')
  url.searchParams.set('type', 'folder')
  url.searchParams.set('sortBy', 'name')
  url.searchParams.set('sortOrder', 'asc')
  url.searchParams.set('limit', '100')
  url.searchParams.set('query', name)
  if (parentId) url.searchParams.set('parentId', parentId)
  const response = await fetchImpl(url, { headers: headers(token, false) })
  if (!response.ok) return ''
  const body = await readJson(response)
  const files = Array.isArray(body.files) ? body.files as { id?: string; name?: string; _id?: string }[] : []
  const match = files.find((file) => file.name === name)
  return match?.id || match?._id || ''
}

async function ensureFolder(fetchImpl: typeof fetch, token: string, location: string, name: string, parentId: string | undefined, log: WriteLog[]) {
  const existing = await findFolder(fetchImpl, token, location, name, parentId)
  if (existing) return existing
  const response = await fetchImpl(`${API}/medias/folder`, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({ name, parentId, altId: location, altType: 'location' }),
  })
  const body = await readJson(response)
  const id = String(body.id ?? body._id ?? '')
  log.push({ step: 'folder', ok: response.ok && Boolean(id), detail: `${name} ${id || response.status}` })
  return id
}

export async function fileContactDocument(
  input: {
    contactId: string
    clientName: string
    fileName: string
    bytes: Buffer
    contentType: string
  },
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  log: WriteLog[] = [],
): Promise<FiledDocument | null> {
  if (!highlevelSendOn(env)) {
    log.push({ step: 'skipped', ok: true, detail: 'HIGHLEVEL_SEND is off. Nothing was written.' })
    return null
  }
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const location = env.HIGHLEVEL_LOCATION_ID?.trim() ?? ''
  if (!token || !location || !input.contactId) return null
  if (input.fileName.includes(BLOCKED_CALENDAR_ID)) throw new Error('Blocked calendar must not be used.')

  const clientsId = await ensureFolder(fetchImpl, token, location, 'Clients', undefined, log)
  const folderName = `${splitClientName(input.clientName).display} - ${input.contactId}`
  const folderId = clientsId ? await ensureFolder(fetchImpl, token, location, folderName, clientsId, log) : ''

  const form = new FormData()
  form.set('hosted', 'false')
  form.set('name', input.fileName)
  form.set('altId', location)
  form.set('altType', 'location')
  if (folderId) form.set('parentId', folderId)
  form.set('file', new Blob([new Uint8Array(input.bytes)], { type: input.contentType }), input.fileName)
  const uploaded = await fetchImpl(`${API}/medias/upload-file`, { method: 'POST', headers: headers(token, false), body: form })
  const media = await readJson(uploaded)
  const mediaId = String(media.fileId ?? media.id ?? '')
  const mediaUrl = String(media.url ?? '')
  log.push({ step: 'media', ok: uploaded.ok, detail: `${input.fileName} ${mediaUrl || uploaded.status}` })

  let customField = false
  const fieldId = fileFieldId(env)
  if (fieldId) {
    const fieldForm = new FormData()
    fieldForm.set(`${fieldId}_${randomUUID()}`, new Blob([new Uint8Array(input.bytes)], { type: input.contentType }), input.fileName)
    const fieldUpload = await fetchImpl(`${API}/forms/upload-custom-files?contactId=${encodeURIComponent(input.contactId)}&locationId=${encodeURIComponent(location)}`, {
      method: 'POST',
      headers: headers(token, false),
      body: fieldForm,
    })
    customField = fieldUpload.ok
    log.push({ step: 'custom-field', ok: customField, detail: `${fieldId} ${fieldUpload.status}` })
  } else {
    log.push({ step: 'custom-field', ok: true, detail: 'No GHL_FILE_FIELD_ID. The file was not attached to a contact file field.' })
  }

  const noteBody = `${input.fileName}\n${mediaUrl || 'Media upload did not return a link.'}\nFiled by the field app. No customer message was sent.`
  const note = await fetchImpl(`${API}/contacts/${encodeURIComponent(input.contactId)}/notes`, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({ body: noteBody, title: input.fileName }),
  })
  const noteJson = await readJson(note)
  const noteId = String((noteJson.note as { id?: string } | undefined)?.id ?? noteJson.id ?? '')
  log.push({ step: 'note', ok: note.ok, detail: `${input.fileName} ${noteId || note.status}` })

  return { fileName: input.fileName, mediaUrl, mediaId, folderId, customField, noteId }
}
