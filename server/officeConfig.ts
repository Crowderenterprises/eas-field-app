import type { CatalogItem, StoreData, Tech } from '../shared/types.ts'
import { OWNER_TECH_ID } from './sampleData.ts'

export type OfficeTechConfig = {
  id: string
  name: string
  phone?: string
  highlevelUserId?: string
  commissionRate?: number
  payMode?: Tech['payMode']
  areas?: string[]
}

export type OfficeConfig = {
  techs: OfficeTechConfig[]
  priceBook?: CatalogItem[]
}

export function readOfficeConfig(env: NodeJS.ProcessEnv = process.env): OfficeConfig | null {
  const raw = env.OFFICE_CONFIG?.trim()
  if (!raw) return null
  const parsed = JSON.parse(raw) as OfficeConfig
  if (!parsed || !Array.isArray(parsed.techs)) throw new Error('OFFICE_CONFIG needs a techs list.')
  return parsed
}

export function applyOfficeConfig(data: StoreData, env: NodeJS.ProcessEnv = process.env) {
  for (const item of data.catalog) {
    item.sample = false
    item.description = item.description.replace(/\s*Sample price\.?/g, '').replace(/\s*Sample item\.?/g, '').trim()
  }
  const config = readOfficeConfig(env)
  if (!config) return
  if (config.priceBook?.length) {
    data.catalog = config.priceBook.map((item, index) => ({
      ...item,
      sample: false,
      sortOrder: item.sortOrder || index + 1,
      checklist: item.checklist ?? [],
      active: item.active !== false,
      unit: item.unit || 'job',
    }))
  }
  const next: Tech[] = []
  for (const row of config.techs) {
    const id = String(row.id || '').trim()
    const name = String(row.name || '').trim()
    if (!id || !name) continue
    const existing = data.techs.find((tech) => tech.id === id)
    next.push({
      id,
      name,
      phone: row.phone || existing?.phone || '',
      commissionRate: typeof row.commissionRate === 'number' ? row.commissionRate : (existing?.commissionRate ?? 0.3),
      color: existing?.color || '#1B354B',
      active: true,
      payMode: row.payMode || existing?.payMode || 'percent',
      flatByItem: existing?.flatByItem ?? {},
      tipsEnabled: existing?.tipsEnabled ?? true,
      tipSplit: 'tech',
      tipTechShare: 1,
      areas: (row.areas ?? []).map((value, index) => ({ id: `${id}_area_${index}`, kind: 'zip' as const, value })),
      homeAddress: existing?.homeAddress,
      homeLat: existing?.homeLat,
      homeLng: existing?.homeLng,
    })
  }
  if (next.length) data.techs = next
  if (!data.techs.some((tech) => tech.id === OWNER_TECH_ID)) {
    data.techs.unshift({
      id: OWNER_TECH_ID,
      name: 'Ben',
      phone: '',
      commissionRate: 0.3,
      color: '#1B354B',
      active: true,
      payMode: 'percent',
      flatByItem: {},
      tipsEnabled: true,
      tipSplit: 'tech',
      tipTechShare: 1,
      areas: [],
    })
  }
}

/** Mr. Crowder's HighLevel user. The pilot has no OFFICE_CONFIG, so this mapping stays in the app. */
export const CROWDER_HIGHLEVEL_USER_ID = 'IJQgtvjoavGcYSQ8efSD'

const BUILTIN_HIGHLEVEL_USERS: Record<string, string> = {
  [CROWDER_HIGHLEVEL_USER_ID]: OWNER_TECH_ID,
}

export function techIdForHighLevelUser(userId: string | undefined, env: NodeJS.ProcessEnv = process.env): string | null {
  const id = userId?.trim()
  if (!id) return null
  const config = readOfficeConfig(env)
  const match = config?.techs.find((tech) => tech.highlevelUserId?.trim() === id)
  if (match?.id) return match.id
  return BUILTIN_HIGHLEVEL_USERS[id] ?? null
}

export function highLevelUserIdForTech(techId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string {
  const id = techId?.trim()
  if (!id) return ''
  const configured = readOfficeConfig(env)?.techs.find((tech) => tech.id === id)?.highlevelUserId?.trim() ?? ''
  if (configured) return configured
  const builtin = Object.entries(BUILTIN_HIGHLEVEL_USERS).find(([, tech]) => tech === id)
  return builtin?.[0] ?? ''
}
