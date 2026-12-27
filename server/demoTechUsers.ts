import type { StoreData } from '../shared/types.ts'
import { applyAllowedUsers, syncAllowedTechs, type AllowedUser } from './allowedUsers.ts'
import { OWNER_TECH_ID, sampleDataOn } from './sampleData.ts'

export const DEMO_CUSTOMER_JOB_ID = 'job_demo_customer'

/** Sample-data only. DEMO_TECH_USERS is ignored when sample data is off. */
export function parseDemoTechUsers(raw: string | undefined): AllowedUser[] {
  const text = raw?.trim() ?? ''
  if (!text) return []
  const parsed = JSON.parse(text) as unknown
  if (!Array.isArray(parsed)) throw new Error('DEMO_TECH_USERS needs a JSON list.')
  const users: AllowedUser[] = []
  for (const row of parsed) {
    if (!row || typeof row !== 'object') continue
    const item = row as Record<string, unknown>
    const email = String(item.email ?? '').trim().toLowerCase()
    if (!email.includes('@')) continue
    const commission = Number(item.commission ?? item.commissionRate)
    const commissionRate = Number.isFinite(commission) ? (commission > 1 ? commission / 100 : commission) : 0.3
    users.push({
      email,
      role: 'technician',
      techId: null,
      name: String(item.name ?? '').trim().slice(0, 80) || email,
      commissionRate,
      active: true,
    })
  }
  return users
}

/** Seed demo Google technicians and give the demo job to the first one. */
export function applyDemoTechUsers(data: StoreData, env: NodeJS.ProcessEnv = process.env): { seeded: number; techId: string | null } {
  if (!sampleDataOn(env)) return { seeded: 0, techId: null }
  const users = parseDemoTechUsers(env.DEMO_TECH_USERS)
  if (users.length === 0) return { seeded: 0, techId: null }
  applyAllowedUsers(data, users, OWNER_TECH_ID)
  syncAllowedTechs(data)
  const firstEmail = users[0]?.email
  const techId = data.googleAllowlist.find((entry) => entry.email === firstEmail && entry.active)?.techId ?? null
  const job = data.jobs.find((entry) => entry.id === DEMO_CUSTOMER_JOB_ID)
  if (job && techId) job.techId = techId
  return { seeded: users.length, techId }
}
