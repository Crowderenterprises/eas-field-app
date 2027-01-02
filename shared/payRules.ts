import type { CatalogItem, Job, JobLine, PayMode, Tech } from './types.ts'

/** Line amount = quantity x unit price. Missing quantity counts as 1. */
function lineTotalAmount(line: { price: number; quantity?: number | null }): number {
  const quantity = Number(line.quantity)
  const count = Number.isFinite(quantity) && quantity > 0 ? quantity : 1
  return Math.round((Number(line.price) || 0) * count * 100) / 100
}

export const MATERIALS_CATEGORY = 'Add-ons/Materials'

export function isMaterialsCategory(category: string | undefined) {
  return (category ?? '').trim().toLowerCase().replace(/\s*\/\s*/g, '/') === 'add-ons/materials'
}

export function lineIsMaterials(line: Pick<JobLine, 'catalogId' | 'partsMaterials'>, catalog: CatalogItem[]) {
  if (line.partsMaterials) return true
  const item = line.catalogId ? catalog.find((entry) => entry.id === line.catalogId) : undefined
  return isMaterialsCategory(item?.category)
}

export function materialsTotal(job: Job, catalog: CatalogItem[]) {
  return job.lines.reduce((sum, line) => sum + (lineIsMaterials(line, catalog) ? lineTotalAmount(line) : 0), 0)
}

export function payModeLabel(mode: PayMode | undefined) {
  if (mode === 'flat') return 'Flat amount per job type'
  if (mode === 'percent_after_materials') return '% of the job total after parts and materials'
  return '% of the job total before tips and the card fee'
}

export function parseZips(text: string) {
  const found = text.split(/[\s,;]+/).map((part) => part.trim()).filter(Boolean)
  const zips: string[] = []
  for (const zip of found) {
    if (!/^\d{5}$/.test(zip)) throw new Error(`${zip} is not a 5-digit ZIP code.`)
    if (!zips.includes(zip)) zips.push(zip)
  }
  return zips
}

export function techIdForZip(techs: Tech[], zip: string) {
  const clean = zip.trim()
  if (!/^\d{5}$/.test(clean)) return null
  return techs.find((tech) => tech.active !== false && (tech.areas ?? []).some((area) => area.kind === 'zip' && area.value === clean))?.id ?? null
}
