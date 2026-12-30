/** Estimate, change-order, and invoice PDFs ported from the EAS-Estimates layout. */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import { documentTermsVersion, termsSet } from '../shared/estimateTerms.ts'
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'

const PAGE_W = 612
const PAGE_H = 792
const LEFT = 40
const RIGHT = 572
const BOTTOM = 52

const teal = rgb(36 / 255, 124 / 255, 123 / 255)
const navy = rgb(27 / 255, 53 / 255, 75 / 255)
const band = rgb(240 / 255, 248 / 255, 250 / 255)
const totalBg = rgb(230 / 255, 245 / 255, 244 / 255)
const ink = rgb(27 / 255, 42 / 255, 56 / 255)
const muted = rgb(82 / 255, 104 / 255, 121 / 255)
const line = rgb(211 / 255, 224 / 255, 230 / 255)
const white = rgb(1, 1, 1)

const BRAND = {
  name: 'Express Air Solutions',
  phone: '(470) 470-4078',
  email: 'support@expressairsolutions.com',
  issuedBy: 'Estimate issued by Crowder Air Solutions LLC',
}


const SCOPE_NOTE = 'Final scope and pricing are subject to site conditions and customer approval.'
const THANKS = 'Thank you for choosing Express Air Solutions.'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export type DocumentKind = 'estimate' | 'invoice' | 'change_order'

export type DocumentPdfInput = {
  kind: DocumentKind
  number: string
  customerName: string
  customerPhone: string
  serviceAddress: string
  issuedDate: string
  validUntil: string
  deliveryContact?: string
  lines: { name: string; description: string; quantity: number; price: number }[]
  subtotal: number
  surcharge: number
  total: number
  paid: boolean
  payments: { label: string; amount: number }[]
  signatureName: string
  signaturePng: Buffer | null
  signedAt: string | null
  estimateNumber?: string
  changeOrderSignatures?: { number: number; name: string; png: Buffer | null; signedAt: string | null }[]
  photos: { bytes: Buffer; contentType: string; caption: string }[]
  photosHeading?: string
  /** Terms version stamped when the document was signed ('v6'); missing on documents signed before v6. */
  termsVersion?: string | null
}

function win(text: string) {
  return text
    .replace(/[A-Z0-9._%+-]+@(?:gmail|googlemail)\.com/gi, '')
    .replace(/enterprisescrowder/gi, '')
    .replaceAll('—', '-')
    .replaceAll('–', '-')
    .replaceAll('☐', '')
}

function money(amount: number) {
  const cents = Math.round(amount * 100)
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const dollars = Math.floor(abs / 100)
  const rem = abs % 100
  return `${sign}$${dollars.toLocaleString('en-US')}.${String(rem).padStart(2, '0')}`
}

function formatQty(qty: number) {
  if (Number.isInteger(qty)) return String(qty)
  return String(Math.round(qty * 1000) / 1000)
}

function longDate(iso: string) {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number)
  if (!year || !month || !day) return iso
  return `${MONTHS[month - 1]} ${day}, ${year}`
}

function signedWhen(iso: string) {
  const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso))
  const time = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
  return `${date}, ${time} ET`
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number) {
  const lines: string[] = []
  for (const paragraph of win(text).split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean)
    let current = ''
    for (const word of words) {
      const next = current ? `${current} ${word}` : word
      if (font.widthOfTextAtSize(next, size) <= maxWidth) current = next
      else {
        if (current) lines.push(current)
        current = word
      }
    }
    lines.push(current)
  }
  return lines.length ? lines : ['']
}

function baseline(top: number, size: number) {
  return PAGE_H - top - size
}

function titleFor(kind: DocumentKind) {
  if (kind === 'invoice') return 'INVOICE'
  if (kind === 'change_order') return 'CHANGE ORDER'
  return 'ESTIMATE'
}

function totalLabel(kind: DocumentKind, paid: boolean) {
  if (kind === 'invoice') return paid ? 'TOTAL PAID' : 'TOTAL INVOICE'
  if (kind === 'change_order') return 'NEW TOTAL'
  return 'TOTAL ESTIMATE'
}

export async function renderDocumentPdf(input: DocumentPdfInput): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const heading = titleFor(input.kind)
  doc.setTitle(`${heading} ${input.number}`)
  doc.setAuthor(BRAND.name)
  doc.setCreator(BRAND.name)
  doc.setProducer(BRAND.name)
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const logoPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'brand/logo.png')
  const logo = await doc.embedPng(fs.readFileSync(logoPath))
  const signature = input.signaturePng ? await doc.embedPng(input.signaturePng).catch(() => null) : null
  const pages: PDFPage[] = []

  const addPage = () => {
    const page = doc.addPage([PAGE_W, PAGE_H])
    page.drawRectangle({ x: 0, y: PAGE_H - 9, width: PAGE_W, height: 9, color: teal })
    pages.push(page)
    return page
  }

  let page = addPage()
  let top = drawCoverHeader(page, heading, input.number, logo, font, bold)
  top = drawMeta(page, input, top, font, bold)
  top += 8
  top = drawTableHeader(page, top, bold)

  for (let index = 0; index < input.lines.length; index += 1) {
    const item = input.lines[index]
    const nameLines = wrap(item.name, bold, 9.5, 338)
    const explLines = item.description ? wrap(item.description, font, 8.5, 338) : []
    const rowH = 8 + nameLines.length * 12 + explLines.length * 11 + 4
    if (top + rowH > PAGE_H - BOTTOM - 120) {
      page = addPage()
      top = drawMiniHeader(page, heading, input.number, logo, font, bold)
      top = drawTableHeader(page, top, bold)
    }
    if (index % 2 === 0) {
      page.drawRectangle({ x: LEFT, y: PAGE_H - top - rowH, width: RIGHT - LEFT, height: rowH, color: band })
    }
    let textTop = top + 5
    for (const lineText of nameLines) {
      page.drawText(lineText, { x: LEFT + 8, y: baseline(textTop, 9.5), size: 9.5, font: bold, color: ink })
      textTop += 12
    }
    for (const lineText of explLines) {
      page.drawText(lineText, { x: LEFT + 8, y: baseline(textTop, 8.5), size: 8.5, font, color: muted })
      textTop += 11
    }
    const mid = top + rowH / 2 - 3
    const qty = item.quantity || 1
    drawCentered(page, formatQty(qty), 438, mid, 9.5, font, ink)
    drawRight(page, money(item.price), 508, mid, 9.5, font, ink)
    drawRight(page, money(Math.round(item.price * qty * 100) / 100), RIGHT - 8, mid, 9.5, font, ink)
    top += rowH
  }

  top += 14
  if (top + 130 > PAGE_H - BOTTOM) {
    page = addPage()
    top = drawMiniHeader(page, heading, input.number, logo, font, bold)
  }
  top = drawTotals(page, input, top, font, bold)
  top += 12
  const terms = termsSet(documentTermsVersion(Boolean(input.signatureName || input.signedAt), input.termsVersion))
  const TERMS = terms.terms
  for (const paragraph of [terms.paymentOptions, SCOPE_NOTE]) {
    const lines = wrap(paragraph, font, 8.5, RIGHT - LEFT)
    for (const lineText of lines) {
      page.drawText(lineText, { x: LEFT, y: baseline(top, 8.5), size: 8.5, font, color: ink })
      top += 11
    }
    top += 6
  }

  page = addPage()
  top = drawMiniHeader(page, 'TERMS & ACCEPTANCE', input.number, logo, font, bold)
  page.drawText('Estimate/Invoice Terms', { x: LEFT, y: baseline(top, 12), size: 12, font: bold, color: navy })
  top += 16
  page.drawText(win(`Seller: ${BRAND.name} | ${BRAND.phone} | ${BRAND.email}`), { x: LEFT, y: baseline(top, 8.5), size: 8.5, font, color: muted })
  top += 12
  page.drawText(`Date of transaction: ${longDate(input.issuedDate)}`, { x: LEFT, y: baseline(top, 8.5), size: 8.5, font, color: muted })
  top += 16

  if (!terms.inlineHeadings) {
    // Legacy layout, exactly as documents signed before v6 were rendered.
    TERMS.forEach((term, index) => {
      const titleLines = wrap(`${index + 1}. ${term.title}`, bold, 9, 128)
      const bodyFont = term.strong ? bold : font
      const bodyLines = wrap(term.body, bodyFont, 9, 370)
      const count = Math.max(titleLines.length, bodyLines.length)
      const rowH = count * 12 + 8
      if (top + rowH > PAGE_H - BOTTOM - 150) {
        page = addPage()
        top = drawMiniHeader(page, 'TERMS & ACCEPTANCE', input.number, logo, font, bold)
      }
      if (index % 2 === 0) {
        page.drawRectangle({ x: LEFT, y: PAGE_H - top - rowH, width: RIGHT - LEFT, height: rowH, color: band })
      }
      titleLines.forEach((lineText, lineIndex) => {
        page.drawText(lineText, { x: LEFT + 6, y: baseline(top + 5 + lineIndex * 12, 9), size: 9, font: bold, color: navy })
      })
      bodyLines.forEach((lineText, lineIndex) => {
        page.drawText(lineText, { x: LEFT + 148, y: baseline(top + 5 + lineIndex * 12, 9), size: 9, font: bodyFont, color: ink })
      })
      top += rowH
    })
  } else {
    TERMS.forEach((term, index) => {
      // Inline headings use the full page width so all terms and the signature can share a page.
      const size = 9
      const leading = 11.5
      const maxWidth = RIGHT - LEFT - 12
      const rows: { text: string; bold: boolean }[][] = []
      let row: { text: string; bold: boolean }[] = []
      let width = 0
      const words = [
        ...((index + 1) + '. ' + term.title + '.').split(/\s+/).map(text => ({ text, bold: true })),
        ...win(term.body).split(/\s+/).map(text => ({ text, bold: Boolean(term.strong) })),
      ]
      for (const word of words) {
        const f = word.bold ? bold : font
        const ww = f.widthOfTextAtSize(word.text, size)
        const space = row.length ? font.widthOfTextAtSize(' ', size) : 0
        if (row.length && width + space + ww > maxWidth) {
          rows.push(row)
          row = []
          width = 0
        }
        const gap = row.length ? font.widthOfTextAtSize(' ', size) : 0
        row.push(word)
        width += gap + ww
      }
      if (row.length) rows.push(row)
      const rowH = rows.length * leading + 6
      if (top + rowH > PAGE_H - BOTTOM - 170) {
        page = addPage()
        top = drawMiniHeader(page, 'TERMS & ACCEPTANCE', input.number, logo, font, bold)
      }
      if (index % 2 === 0) {
        page.drawRectangle({ x: LEFT, y: PAGE_H - top - rowH, width: RIGHT - LEFT, height: rowH, color: band })
      }
      rows.forEach((lineWords, lineIndex) => {
        let x = LEFT + 6
        lineWords.forEach((word, j) => {
          if (j) x += font.widthOfTextAtSize(' ', size)
          const f = word.bold ? bold : font
          page.drawText(word.text, { x, y: baseline(top + 3 + lineIndex * leading, size), size, font: f, color: term.strong || word.bold ? navy : ink })
          x += f.widthOfTextAtSize(word.text, size)
        })
      })
      top += rowH
    })
  }

  top += 12
  if (terms.inlineHeadings && top > PAGE_H - BOTTOM - 160) {
    page = addPage()
    top = drawMiniHeader(page, 'TERMS & ACCEPTANCE', input.number, logo, font, bold)
  }
  const delivery = input.deliveryContact?.trim() || 'on file'
  const agree = `I agree to the e-delivery consent in term ${terms.eDeliveryTerm}. Email/phone for delivery: ${delivery}`
  page.drawRectangle({ x: LEFT, y: PAGE_H - top - 11, width: 10, height: 10, borderColor: navy, borderWidth: 1 })
  if (input.signatureName) drawCheck(page, LEFT, PAGE_H - top - 11)
  const agreeLines = wrap(agree, font, 9, RIGHT - LEFT - 18)
  agreeLines.forEach((lineText, lineIndex) => {
    page.drawText(lineText, { x: LEFT + 16, y: baseline(top + lineIndex * 12, 9), size: 9, font, color: ink })
  })
  top += agreeLines.length * 12 + 10
  if (input.kind === 'invoice') {
    const embed = async (bytes: Buffer | null): Promise<PDFImage | null> => {
      if (!bytes) return null
      try {
        return bytes[0] === 0xff && bytes[1] === 0xd8 ? await doc.embedJpg(new Uint8Array(bytes)) : await doc.embedPng(bytes)
      } catch {
        return null
      }
    }
    const col = (RIGHT - LEFT) / 3
    const blocks = [
      ...(input.signatureName ? [{ title: 'Approved and signed by ' + input.signatureName + (input.signedAt ? ' on ' + signedWhen(input.signedAt) : ''), name: input.signatureName, image: await embed(input.signaturePng), signedAt: input.signedAt }] : []),
      ...(await Promise.all((input.changeOrderSignatures ?? []).map(async (order) => ({
        title: 'Change order CO' + order.number + ' signed by ' + order.name + (order.signedAt ? ' on ' + signedWhen(order.signedAt) : ''),
        name: order.name,
        image: await embed(order.png),
        signedAt: order.signedAt,
      })))),
    ]
    if (input.signatureName) {
      if (top > PAGE_H - BOTTOM - 160) {
        page = addPage()
        top = drawMiniHeader(page, 'TERMS & ACCEPTANCE', input.number, logo, font, bold)
      }
      page.drawText(terms.acceptance, { x: LEFT, y: baseline(top, 10), size: 10, font: bold, color: navy })
      top += 22
    }
    for (const block of blocks) {
      const titleLines = wrap(block.title, bold, 10, RIGHT - LEFT)
      const nameLines = wrap(block.name, bold, 9, col - 10)
      const dateLines = wrap(block.signedAt ? signedWhen(block.signedAt) : '', bold, 9, col - 8)
      const rowH = Math.max(48, nameLines.length * 11, dateLines.length * 11)
      const height = titleLines.length * 13 + 6 + rowH + 30
      if (top + height > PAGE_H - BOTTOM) {
        page = addPage()
        top = drawMiniHeader(page, 'TERMS & ACCEPTANCE', input.number, logo, font, bold)
      }
      titleLines.forEach((lineText, index) => {
        page.drawText(lineText, { x: LEFT, y: baseline(top + index * 13, 10), size: 10, font: bold, color: navy })
      })
      top += titleLines.length * 13 + 6
      nameLines.forEach((lineText, index) => {
        page.drawText(lineText, { x: LEFT, y: baseline(top + index * 11, 9), size: 9, font: bold, color: ink })
      })
      if (block.image) {
        const scale = Math.min((col - 16) / block.image.width, rowH / block.image.height)
        page.drawImage(block.image, { x: LEFT + col, y: PAGE_H - top - block.image.height * scale, width: block.image.width * scale, height: block.image.height * scale })
      } else {
        page.drawText('Signed electronically', { x: LEFT + col, y: baseline(top, 9), size: 9, font: bold, color: ink })
      }
      dateLines.forEach((lineText, index) => {
        page.drawText(lineText, { x: LEFT + col * 2, y: baseline(top + index * 11, 9), size: 9, font: bold, color: ink })
      })
      const labels = ['Customer name (printed)', 'Customer signature', 'Date and time signed']
      labels.forEach((label, index) => {
        if (index === 2 && !block.signedAt) return
        const x = LEFT + col * index
        page.drawLine({ start: { x, y: PAGE_H - top - rowH - 3 }, end: { x: x + col - 12, y: PAGE_H - top - rowH - 3 }, thickness: 0.6, color: navy })
        page.drawText(label, { x, y: baseline(top + rowH + 8, 7.5), size: 7.5, font, color: muted })
      })
      top += rowH + 30
    }
  } else {
    page.drawText(terms.acceptance, { x: LEFT, y: baseline(top, 10), size: 10, font: bold, color: navy })
    top += 22
    if (top > PAGE_H - BOTTOM - 160) {
      page = addPage()
      top = drawMiniHeader(page, 'TERMS & ACCEPTANCE', input.number, logo, font, bold)
    }
    const colW = (RIGHT - LEFT) / 3
    drawSignatureColumn(page, LEFT, top, colW - 10, input.signatureName || input.customerName, 'Customer name (printed)', font, bold)
    if (signature) {
      const sigW = Math.min(colW - 16, (signature.width / signature.height) * 36)
      page.drawImage(signature, { x: LEFT + colW, y: PAGE_H - top - 36, width: sigW, height: 36 })
    }
    page.drawLine({ start: { x: LEFT + colW, y: PAGE_H - top - 40 }, end: { x: LEFT + colW * 2 - 12, y: PAGE_H - top - 40 }, thickness: 0.6, color: navy })
    const signatureCaption = 'Customer signature (I accept this Estimate and the terms)'
    wrap(signatureCaption, font, 7.5, colW - 12).forEach((lineText, lineIndex) => {
      page.drawText(lineText, { x: LEFT + colW, y: baseline(top + 44 + lineIndex * 9, 7.5), size: 7.5, font, color: muted })
    })
    drawSignatureColumn(page, LEFT + colW * 2, top, colW - 8, input.signedAt ? signedWhen(input.signedAt) : '', 'Date', font, bold)
    top += 78
    for (const order of input.changeOrderSignatures ?? []) {
      const orderImage = order.png ? await doc.embedPng(order.png).catch(() => null) : null
      const line = `Change order CO${order.number} signed by ${order.name}${order.signedAt ? ` on ${signedWhen(order.signedAt)}` : ''}`
      page.drawText(win(line), { x: LEFT, y: baseline(top, 9), size: 9, font: bold, color: navy })
      top += 14
      if (orderImage) {
        const sigW = Math.min(140, (orderImage.width / orderImage.height) * 28)
        page.drawImage(orderImage, { x: LEFT, y: PAGE_H - top - 28, width: sigW, height: 28 })
        top += 34
      }
    }
    }


  page = addPage()
  top = drawMiniHeader(page, 'PHOTOS', input.number, logo, font, bold)
  page.drawText(win(input.photosHeading || 'Job Photos'), { x: LEFT, y: baseline(top, 13), size: 13, font: bold, color: navy })
  top += 20
  const embedded: { image: PDFImage; caption: string }[] = []
  for (const photo of input.photos) {
    try {
      embedded.push({ image: await embedAny(doc, photo.bytes, photo.contentType), caption: photo.caption })
    } catch {
      // A photo pdf-lib cannot read stays off the page instead of failing the estimate.
    }
  }
  if (embedded.length === 0) {
    page.drawText('No photos were attached to this estimate.', { x: LEFT, y: baseline(top, 9), size: 9, font, color: muted })
  }
  const maxH = embedded.length >= 3 ? 175 : embedded.length === 2 ? 240 : 360
  embedded.forEach((photo, index) => {
    let width = 480
    let height = width * (photo.image.height / photo.image.width)
    if (height > maxH) {
      height = maxH
      width = height * (photo.image.width / photo.image.height)
    }
    const captionLines = wrap(`Photo ${index + 1}: ${photo.caption || 'Job photo'}`, font, 9, 460)
    const block = height + 8 + captionLines.length * 12 + 12
    if (top + block > PAGE_H - BOTTOM) {
      page = addPage()
      top = drawMiniHeader(page, 'PHOTOS', input.number, logo, font, bold)
    }
    page.drawImage(photo.image, { x: (PAGE_W - width) / 2, y: PAGE_H - top - height, width, height })
    top += height + 8
    for (const lineText of captionLines) {
      drawCentered(page, lineText, PAGE_W / 2, top, 9, font, muted)
      top += 12
    }
    top += 12
  })

  pages.forEach((printed, index) => {
    printed.drawLine({ start: { x: LEFT, y: 40 }, end: { x: RIGHT, y: 40 }, thickness: 0.7, color: line })
    printed.drawText(THANKS, { x: LEFT, y: 26, size: 8.5, font, color: muted })
    const label = `Page ${index + 1} of ${pages.length}`
    printed.drawText(label, { x: RIGHT - font.widthOfTextAtSize(label, 8.5), y: 26, size: 8.5, font, color: muted })
  })

  return Buffer.from(await doc.save())
}

function drawCoverHeader(page: PDFPage, title: string, number: string, logo: PDFImage, font: PDFFont, bold: PDFFont) {
  const logoW = 168
  const logoH = logoW * (logo.height / logo.width)
  const top = 20
  page.drawImage(logo, { x: LEFT, y: PAGE_H - top - logoH, width: logoW, height: logoH })
  const titleW = bold.widthOfTextAtSize(title, 22)
  page.drawText(title, { x: RIGHT - titleW, y: PAGE_H - top - 24, size: 22, font: bold, color: navy })
  const numberText = `No. ${number}`
  page.drawText(numberText, { x: RIGHT - font.widthOfTextAtSize(numberText, 10), y: PAGE_H - top - 40, size: 10, font, color: muted })
  let y = top + logoH + 8
  page.drawText(`${BRAND.phone}  |  ${BRAND.email}`, { x: LEFT, y: baseline(y, 9), size: 9, font, color: muted })
  y += 13
  page.drawText(BRAND.issuedBy, { x: LEFT, y: baseline(y, 9), size: 9, font, color: ink })
  y += 14
  page.drawLine({ start: { x: LEFT, y: PAGE_H - y }, end: { x: RIGHT, y: PAGE_H - y }, thickness: 0.6, color: line })
  return y + 12
}

function drawMiniHeader(page: PDFPage, title: string, number: string, logo: PDFImage, font: PDFFont, bold: PDFFont) {
  const top = 20
  const logoW = 92
  const logoH = logoW * (logo.height / logo.width)
  page.drawImage(logo, { x: LEFT, y: PAGE_H - top - logoH, width: logoW, height: logoH })
  page.drawText(title, { x: RIGHT - bold.widthOfTextAtSize(title, 13), y: PAGE_H - top - 16, size: 13, font: bold, color: navy })
  const no = `No. ${number}`
  page.drawText(no, { x: RIGHT - font.widthOfTextAtSize(no, 9), y: PAGE_H - top - 30, size: 9, font, color: muted })
  const contactX = LEFT + logoW + 10
  page.drawText(`${BRAND.phone}  |  ${BRAND.email}`, { x: contactX, y: PAGE_H - top - 16, size: 8, font, color: muted })
  page.drawText(BRAND.issuedBy, { x: contactX, y: PAGE_H - top - 28, size: 8, font, color: ink })
  const y = top + Math.max(logoH, 36) + 8
  page.drawLine({ start: { x: LEFT, y: PAGE_H - y }, end: { x: RIGHT, y: PAGE_H - y }, thickness: 0.6, color: line })
  return y + 14
}

function drawMeta(page: PDFPage, input: DocumentPdfInput, top: number, font: PDFFont, bold: PDFFont) {
  page.drawText('PREPARED FOR', { x: LEFT, y: baseline(top, 8), size: 8, font: bold, color: muted })
  drawRight(page, input.kind === 'invoice' ? 'INVOICE DATE' : 'ESTIMATE DATE', RIGHT, top, 8, bold, muted)
  let y = top + 14
  page.drawText(win(input.customerName), { x: LEFT, y: baseline(y, 12), size: 12, font: bold, color: ink })
  drawRight(page, longDate(input.issuedDate), RIGHT, y, 11, font, ink)
  y += 16
  if (input.customerPhone) page.drawText(win(input.customerPhone), { x: LEFT, y: baseline(y, 9), size: 9, font, color: ink })
  drawRight(page, input.paid ? 'STATUS' : 'VALID UNTIL', RIGHT, y, 8, bold, muted)
  y += 12
  const addressLines = wrap(input.serviceAddress, font, 9, 320)
  addressLines.forEach((lineText, index) => {
    page.drawText(lineText, { x: LEFT, y: baseline(y + index * 12, 9), size: 9, font, color: ink })
  })
  drawRight(page, input.paid ? 'PAID' : longDate(input.validUntil), RIGHT, y, 11, font, ink)
  return y + Math.max(addressLines.length, 1) * 12 + 8
}

function drawTableHeader(page: PDFPage, top: number, bold: PDFFont) {
  const height = 18
  page.drawRectangle({ x: LEFT, y: PAGE_H - top - height, width: RIGHT - LEFT, height, color: navy })
  const textY = PAGE_H - top - 13
  page.drawText('SERVICE / ITEM', { x: LEFT + 8, y: textY, size: 8, font: bold, color: white })
  drawCentered(page, 'QTY', 438, top + 5, 8, bold, white)
  drawRight(page, 'UNIT PRICE', 508, top + 5, 8, bold, white)
  drawRight(page, 'AMOUNT', RIGHT - 8, top + 5, 8, bold, white)
  return top + height
}

function drawTotals(page: PDFPage, input: DocumentPdfInput, top: number, font: PDFFont, bold: PDFFont) {
  let y = top
  const row = (label: string, amount: string) => {
    drawRight(page, label, RIGHT - 100, y, 9.5, font, ink)
    drawRight(page, amount, RIGHT, y, 9.5, font, ink)
    y += 14
  }
  row('Subtotal', money(input.subtotal))
  drawRight(page, 'Card surcharge (credit card only) 3%', RIGHT, y, 8.5, font, muted)
  y += 12
  drawRight(page, input.surcharge > 0 ? money(input.surcharge) : '$0.00 (Zelle/debit - no surcharge)', RIGHT, y, 8.5, font, muted)
  y += 14
  row('Tax', money(0))
  for (const payment of input.payments) row(payment.label, money(-payment.amount))
  y += 6
  const boxW = 246
  const boxH = 26
  const boxX = RIGHT - boxW
  page.drawRectangle({ x: boxX, y: PAGE_H - y - boxH, width: boxW, height: boxH, color: totalBg })
  page.drawText(totalLabel(input.kind, input.paid), { x: boxX + 12, y: PAGE_H - y - 17, size: 11, font: bold, color: teal })
  const amount = money(input.total)
  page.drawText(amount, { x: RIGHT - 12 - bold.widthOfTextAtSize(amount, 12), y: PAGE_H - y - 18, size: 12, font: bold, color: teal })
  return y + boxH
}

function drawSignatureColumn(page: PDFPage, x: number, top: number, width: number, value: string, label: string, font: PDFFont, bold: PDFFont) {
  const lines = wrap(value, bold, 9, width)
  lines.forEach((lineText, index) => {
    page.drawText(lineText, { x, y: baseline(top + index * 11, 9), size: 9, font: bold, color: ink })
  })
  const lineY = PAGE_H - top - Math.max(lines.length * 11, 28) - 2
  page.drawLine({ start: { x, y: lineY }, end: { x: x + width, y: lineY }, thickness: 0.6, color: navy })
  page.drawText(label, { x, y: lineY - 12, size: 7.5, font, color: muted })
}

function drawRight(page: PDFPage, text: string, right: number, top: number, size: number, font: PDFFont, color: ReturnType<typeof rgb>) {
  const safe = win(text)
  page.drawText(safe, { x: right - font.widthOfTextAtSize(safe, size), y: baseline(top, size), size, font, color })
}

function drawCentered(page: PDFPage, text: string, center: number, top: number, size: number, font: PDFFont, color: ReturnType<typeof rgb>) {
  const safe = win(text)
  page.drawText(safe, { x: center - font.widthOfTextAtSize(safe, size) / 2, y: baseline(top, size), size, font, color })
}

function drawCheck(page: PDFPage, x: number, bottom: number) {
  page.drawLine({ start: { x: x + 2, y: bottom + 4 }, end: { x: x + 4, y: bottom + 2 }, thickness: 1.3, color: teal })
  page.drawLine({ start: { x: x + 4, y: bottom + 2 }, end: { x: x + 8.5, y: bottom + 8 }, thickness: 1.3, color: teal })
}

async function embedAny(doc: PDFDocument, bytes: Buffer, contentType: string) {
  if (contentType.includes('png')) return doc.embedPng(bytes)
  try {
    return await doc.embedJpg(bytes)
  } catch {
    return doc.embedPng(bytes)
  }
}

/** Visible text from a PDF, including compressed content streams. */
export function pdfPlainText(pdf: Buffer): string {
  const raw = pdf.toString('latin1')
  const chunks = [raw]
  const streams = /stream\r?\n([\s\S]*?)\r?\nendstream/g
  let match: RegExpExecArray | null
  while ((match = streams.exec(raw))) {
    const bytes = Buffer.from(match[1], 'latin1')
    try {
      chunks.push(inflateSync(bytes).toString('latin1'))
    } catch {
      chunks.push(match[1])
    }
  }
  return chunks.join('\n').replace(/<([0-9A-Fa-f]+)>/g, (_, hex: string) => Buffer.from(hex, 'hex').toString('latin1'))
}

export function pngFromDataUrl(dataUrl: string): Buffer | null {
  const match = /^data:image\/png;base64,(.+)$/.exec(dataUrl)
  if (!match) return null
  return Buffer.from(match[1], 'base64')
}

export function imageFromDataUrl(dataUrl: string): { bytes: Buffer; contentType: string } | null {
  const match = /^data:(image\/(?:jpeg|jpg|png));base64,(.+)$/i.exec(dataUrl)
  if (!match) return null
  const contentType = match[1].toLowerCase() === 'image/png' ? 'image/png' : 'image/jpeg'
  return { bytes: Buffer.from(match[2], 'base64'), contentType }
}
