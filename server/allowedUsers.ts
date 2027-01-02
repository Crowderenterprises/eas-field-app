import type { GoogleAllowEntry, Role, StoreData, Tech } from '../shared/types.ts'
import { sampleDataOn } from './sampleData.ts'

export const ALLOWED_USERS_VALUE_NAME = 'EAS allowed users'
export const NOT_SET_UP = "Your account isn't set up yet — ask the office"

export type AllowedUser = {
  email: string
  role: Role
  techId: string | null
  name: string
  commissionRate?: number
  homeAddress?: string
  phone?: string
  active: boolean
}

const ROLES: Role[] = ['owner', 'office', 'dispatcher', 'technician']

export function ownerGoogleEmails(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.OWNER_GOOGLE_EMAILS ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter((email) => email.includes('@'))
}

export function parseAllowedUsers(raw: string | undefined): AllowedUser[] {
  const text = raw?.trim() ?? ''
  if (!text) return []
  const parsed = JSON.parse(text) as unknown
  const rows = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { users?: unknown }).users) ? (parsed as { users: unknown[] }).users : null)
  if (!rows) throw new Error('ALLOWED_USERS needs a JSON list of users.')
  const users: AllowedUser[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const item = row as Record<string, unknown>
    const email = String(item.email ?? '').trim().toLowerCase()
    const role = ROLES.includes(item.role as Role) ? item.role as Role : null
    if (!email.includes('@') || !role) continue
    const commission = Number(item.commissionRate)
    users.push({
      email,
      role,
      techId: typeof item.techId === 'string' && item.techId.trim() ? item.techId.trim() : null,
      name: String(item.name ?? '').trim().slice(0, 80),
      commissionRate: Number.isFinite(commission) ? commission : undefined,
      homeAddress: typeof item.homeAddress === 'string' ? item.homeAddress.trim().slice(0, 160) : undefined,
      ...(typeof item.phone === 'string' && item.phone.trim() ? { phone: item.phone.trim().slice(0, 40) } : {}),
      active: item.active !== false,
    })
  }
  return users
}

export function allowedUsersJson(entries: GoogleAllowEntry[]): string {
  return JSON.stringify(entries.filter((entry) => entry.active).map((entry) => ({
    email: entry.email,
    role: entry.role,
    techId: entry.techId,
    name: entry.name,
    commissionRate: entry.commissionRate,
    homeAddress: entry.homeAddress,
    ...(entry.phone ? { phone: entry.phone } : {}),
    active: true,
  })))
}

export function highLevelUsersReady(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.HIGHLEVEL_TOKEN?.trim() && env.HIGHLEVEL_LOCATION_ID?.trim()) && !sampleDataOn(env)
}

function highLevelHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Version: '2021-07-28',
  }
}

export async function readHighLevelAllowedUsers(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<AllowedUser[] | null> {
  if (!highLevelUsersReady(env)) return null
  const location = env.HIGHLEVEL_LOCATION_ID!.trim()
  const token = env.HIGHLEVEL_TOKEN!.trim()
  const response = await fetchImpl(`https://services.leadconnectorhq.com/locations/${location}/customValues`, {
    headers: highLevelHeaders(token),
  })
  if (!response.ok) return null
  const body = await response.json().catch(() => ({})) as { customValues?: Array<{ name?: string; value?: string }> }
  const match = (body.customValues ?? []).find((row) => row.name === ALLOWED_USERS_VALUE_NAME)
  if (!match) return null
  try {
    return parseAllowedUsers(match.value)
  } catch {
    return null
  }
}

export async function writeHighLevelAllowedUsers(
  entries: GoogleAllowEntry[],
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<boolean> {
  if (!highLevelUsersReady(env)) return false
  const location = env.HIGHLEVEL_LOCATION_ID!.trim()
  const token = env.HIGHLEVEL_TOKEN!.trim()
  const value = allowedUsersJson(entries)
  const listed = await fetchImpl(`https://services.leadconnectorhq.com/locations/${location}/customValues`, {
    headers: highLevelHeaders(token),
  })
  if (!listed.ok) return false
  const body = await listed.json().catch(() => ({})) as { customValues?: Array<{ id?: string; name?: string }> }
  const match = (body.customValues ?? []).find((row) => row.name === ALLOWED_USERS_VALUE_NAME && row.id)
  const payload = JSON.stringify({ name: ALLOWED_USERS_VALUE_NAME, value })
  const response = match?.id
    ? await fetchImpl(`https://services.leadconnectorhq.com/locations/${location}/customValues/${match.id}`, {
      method: 'PUT',
      headers: highLevelHeaders(token),
      body: payload,
    })
    : await fetchImpl(`https://services.leadconnectorhq.com/locations/${location}/customValues`, {
      method: 'POST',
      headers: highLevelHeaders(token),
      body: payload,
    })
  return response.ok
}

export function applyAllowedUsers(data: StoreData, users: AllowedUser[], ownerTechId: string) {
  for (const user of users) {
    const existing = data.googleAllowlist.find((entry) => entry.email === user.email)
    if (existing) {
      existing.role = user.role
      existing.techId = user.techId
      existing.name = user.name || existing.name
      existing.active = user.active
      if (user.commissionRate != null) existing.commissionRate = user.commissionRate
      if (user.homeAddress != null) existing.homeAddress = user.homeAddress
      if (user.phone) existing.phone = user.phone
    } else {
      data.googleAllowlist.push({
        id: `gacc_${user.email.replace(/[^a-z0-9]/g, '').slice(0, 16) || 'user'}`,
        email: user.email,
        role: user.role,
        techId: user.techId,
        name: user.name,
        active: user.active,
        commissionRate: user.commissionRate,
        homeAddress: user.homeAddress,
        ...(user.phone ? { phone: user.phone } : {}),
      })
    }
    if (user.role === 'technician' && user.active) ensureTech(data, user)
  }
  for (const email of ownerGoogleEmails()) {
    const existing = data.googleAllowlist.find((entry) => entry.email === email)
    if (existing) {
      existing.role = 'owner'
      existing.active = true
      existing.techId = data.techs.some((tech) => tech.id === ownerTechId) ? ownerTechId : existing.techId
    } else {
      data.googleAllowlist.push({
        id: `gacc_owner_${email.replace(/[^a-z0-9]/g, '').slice(0, 12)}`,
        email,
        role: 'owner',
        techId: data.techs.some((tech) => tech.id === ownerTechId) ? ownerTechId : null,
        name: 'Mr. Crowder',
        active: true,
      })
    }
  }
}

function ensureTech(data: StoreData, user: AllowedUser) {
  const id = user.techId || `tech_${user.email.split('@')[0]?.replace(/[^a-z0-9]/g, '').slice(0, 24) || 'new'}`
  user.techId = id
  const existing = data.techs.find((tech) => tech.id === id)
  if (existing) {
    existing.active = true
    if (!existing.name && user.name) existing.name = user.name
    if (typeof user.commissionRate === 'number') existing.commissionRate = user.commissionRate
    const homeLat = Number(existing.homeLat)
    const homeLng = Number(existing.homeLng)
    const homeSaved = Boolean(existing.homeAddress) && Number.isFinite(homeLat) && Number.isFinite(homeLng) && !(homeLat === 0 && homeLng === 0)
    if (user.homeAddress && !homeSaved) existing.homeAddress = user.homeAddress
  } else {
    const tech: Tech = {
      id,
      name: user.name || user.email,
      phone: user.phone || '',
      commissionRate: typeof user.commissionRate === 'number' ? user.commissionRate : 0.3,
      color: '#1B354B',
      active: true,
      payMode: 'percent',
      flatByItem: {},
      tipsEnabled: true,
      tipSplit: 'tech',
      tipTechShare: 1,
      areas: [],
      homeAddress: user.homeAddress || '',
    }
    data.techs.push(tech)
  }
  const entry = data.googleAllowlist.find((row) => row.email === user.email)
  if (entry) entry.techId = id
}

/** Put every active allowed technician on the tech list, including before that person signs in. */
export function syncAllowedTechs(data: StoreData): boolean {
  let changed = false
  for (const entry of data.googleAllowlist ?? []) {
    if (!entry.active || entry.role !== 'technician') continue
    const beforeId = entry.techId
    const present = Boolean(entry.techId && data.techs.some((tech) => tech.id === entry.techId && tech.active))
    ensureTech(data, {
      email: entry.email,
      role: 'technician',
      techId: entry.techId,
      name: entry.name,
      commissionRate: entry.commissionRate,
      homeAddress: entry.homeAddress,
      phone: entry.phone,
      active: true,
    })
    if (!present || entry.techId !== beforeId) changed = true
  }
  return changed
}

export function allowedTechsMissing(data: StoreData): boolean {
  return (data.googleAllowlist ?? []).some((entry) => {
    if (!entry.active || entry.role !== 'technician') return false
    if (!entry.techId) return true
    const tech = data.techs.find((row) => row.id === entry.techId)
    return !tech || !tech.active
  })
}
