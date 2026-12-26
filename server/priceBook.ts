export type PriceImportRow = {
  category: string
  item: string
  unit: string
  recommendedPrice: number
}

export function parsePriceCsv(text: string): PriceImportRow[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (lines.length < 2) throw new Error('CSV needs a header and at least one item.')
  const header = splitCsv(lines[0]).map((cell) => cell.trim().toLowerCase())
  const categoryAt = header.indexOf('category')
  const itemAt = header.indexOf('item')
  const unitAt = header.indexOf('unit')
  const priceAt = header.indexOf('recommended_price')
  if (categoryAt < 0 || itemAt < 0 || unitAt < 0 || priceAt < 0) {
    throw new Error('CSV columns must be category, item, unit, recommended_price.')
  }
  return lines.slice(1).map((line, index) => {
    const cells = splitCsv(line)
    const category = (cells[categoryAt] ?? '').trim()
    const item = (cells[itemAt] ?? '').trim()
    const unit = (cells[unitAt] ?? '').trim() || 'job'
    const recommendedPrice = Number(cells[priceAt])
    if (!category || !item) throw new Error(`Row ${index + 2} needs a category and an item.`)
    if (!Number.isFinite(recommendedPrice) || recommendedPrice <= 0) throw new Error(`Row ${index + 2} needs a recommended price.`)
    return { category, item, unit, recommendedPrice }
  })
}

function splitCsv(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"'
        i += 1
      } else quoted = !quoted
    } else if (char === ',' && !quoted) {
      cells.push(current)
      current = ''
    } else current += char
  }
  cells.push(current)
  return cells
}
