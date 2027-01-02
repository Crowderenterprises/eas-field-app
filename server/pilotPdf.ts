/** Small PDF writer for estimates, invoices, receipts, and JPEG job photos. */

function escapePdf(text: string) {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let offset = 2
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null
    const marker = bytes[offset + 1]
    const length = bytes.readUInt16BE(offset + 2)
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) }
    }
    offset += 2 + length
  }
  return null
}

export function jpegFromDataUrl(dataUrl: string): Buffer | null {
  const match = /^data:image\/jpeg;base64,(.+)$/.exec(dataUrl)
  if (!match) return null
  return Buffer.from(match[1], 'base64')
}

export type PdfPhoto = { label: string; jpeg: Buffer }

export function buildPdf(lines: string[], photos: Array<Buffer | PdfPhoto> = []): Buffer {
  const objects: Buffer[] = []
  const add = (body: string | Buffer) => {
    objects.push(typeof body === 'string' ? Buffer.from(body, 'utf8') : body)
    return objects.length
  }
  const pageIds: number[] = []
  const contentIds: number[] = []
  const imageIds: number[] = []

  const text = lines.slice(0, 40).map((line, index) => `BT /F1 11 Tf 48 ${740 - index * 16} Td (${escapePdf(line.slice(0, 110))}) Tj ET`).join('\n')
  contentIds.push(add(`<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`))
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')

  for (const photo of photos) {
    const jpeg = Buffer.isBuffer(photo) ? photo : photo.jpeg
    const label = Buffer.isBuffer(photo) ? '' : photo.label
    const size = jpegSize(jpeg)
    if (!size) continue
    const imageId = add(Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${size.width} /Height ${size.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
      jpeg,
      Buffer.from('\nendstream'),
    ]))
    imageIds.push(imageId)
    const height = Math.min(620, Math.round(500 * size.height / size.width))
    const caption = label ? `BT /F1 16 Tf 48 740 Td (${escapePdf(label.slice(0, 60))}) Tj ET\n` : ''
    const draw = `${caption}q 500 0 0 ${height} 56 80 cm /Im${imageIds.length} Do Q`
    contentIds.push(add(`<< /Length ${Buffer.byteLength(draw)} >>\nstream\n${draw}\nendstream`))
  }

  const pagesId = objects.length + 1 + contentIds.length
  for (let index = 0; index < contentIds.length; index += 1) {
    const image = index === 0 ? '' : `/XObject << /Im${index} ${imageIds[index - 1]} 0 R >>`
    pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Contents ${contentIds[index]} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> ${image} >> >>`))
  }
  const pages = add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`)
  const catalog = add(`<< /Type /Catalog /Pages ${pages} 0 R >>`)

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n')]
  const offsets = [0]
  for (const object of objects) {
    offsets.push(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
    chunks.push(Buffer.from(`${offsets.length - 1} 0 obj\n`), object, Buffer.from('\nendobj\n'))
  }
  const xref = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  let table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let index = 1; index < offsets.length; index += 1) table += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`
  chunks.push(Buffer.from(`${table}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`))
  return Buffer.concat(chunks)
}

export function splitClientName(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const first = (parts[0] || 'Client').replace(/[^A-Za-z0-9]/g, '') || 'Client'
  const last = (parts.length > 1 ? parts[parts.length - 1] : first).replace(/[^A-Za-z0-9]/g, '') || 'Client'
  const display = parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]}` : (parts[0] || 'Client')
  return { first, last, display }
}

export function documentName(kind: 'Estimate' | 'Invoice' | 'Receipt', clientName: string, number: string, suffix = '') {
  const { first, last } = splitClientName(clientName)
  const safeNumber = number.replace(/[^A-Za-z0-9_-]/g, '') || '1'
  return `${kind}_${first}_${last}_${safeNumber}${suffix}.pdf`
}
