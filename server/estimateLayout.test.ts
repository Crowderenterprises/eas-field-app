import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { imageFromDataUrl, pdfPlainText, renderDocumentPdf } from './estimatePdf.ts'
import { estimateCreatePayload } from './estimatesApi.ts'
import { buildJobDocument, photoPages } from './highlevelSend.ts'
import { refreshSampleEstimateContent } from './seed.ts'
import { Store } from './store.ts'

const root = path.dirname(fileURLToPath(import.meta.url))
const coilBefore = readFileSync(path.join(root, 'sample-coil-before.jpg'))

describe('estimate layout, descriptions, and photos', { concurrency: false }, () => {
  test('the estimate PDF prints each item description and a photos page', async () => {
    const pdf = await renderDocumentPdf({
      kind: 'estimate',
      number: 'EAS-1',
      customerName: 'Andre Mitchell',
      customerPhone: '(404) 555-0103',
      serviceAddress: '415 East Lake Dr, Decatur, GA 30030',
      issuedDate: '2026-12-27',
      validUntil: '2027-01-26',
      deliveryContact: 'andre.mitchell.sample@example.com · (404) 555-0103',
      lines: [{
        name: 'AC disinfection',
        description: 'Treat the indoor coil and condensate drain. The filter condition is noted, the coil access is opened, the treatment is applied, the drain pan is checked, and the system is restarted.',
        quantity: 1,
        price: 179,
      }],
      subtotal: 179,
      surcharge: 0,
      total: 179,
      paid: false,
      payments: [],
      signatureName: '',
      signaturePng: null,
      signedAt: null,
      photos: [{ bytes: coilBefore, contentType: 'image/jpeg', caption: 'Coil BEFORE' }],
      photosHeading: 'Before and after photos',
    })
    const text = pdfPlainText(pdf)
    assert.match(text, /ESTIMATE/)
    assert.match(text, /PREPARED FOR/)
    assert.match(text, /AC disinfection/)
    assert.match(text, /Treat the indoor coil and condensate drain/)
    assert.match(text, /PHOTOS/)
    assert.match(text, /Coil BEFORE/)
    assert.match(text, /support@expressairsolutions\.com/)
    assert.match(text, /\(470\) 470-4078/)
    assert.match(text, /Email\/phone for delivery/)
    assert.equal(text.toLowerCase().includes('gmail.com'), false)
    assert.equal(text.includes('enterprisescrowder'), false)
  })

  test('a PNG job photo is kept for the estimate instead of being dropped', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const image = imageFromDataUrl(png)
    assert.ok(image)
    assert.equal(image?.contentType, 'image/png')
    const pages = photoPages({
      photos: [{ id: 'photo_png', jobId: 'job_1', kind: 'before', label: 'Coil', dataUrl: png, createdAt: '', recordedByName: '', recordedByUserId: null }],
    } as never, 'job_1')
    assert.equal(pages.length, 1)
    assert.equal(pages[0]?.contentType, 'image/png')
  })

  test('the demo estimate preview and the signing payload include descriptions and photos', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-estimate-layout-'))
    const store = new Store(path.join(dir, 'store.json'))
    const data = await store.bootstrap()
    const duct = data.catalog.find((item) => item.id === 'cat_duct')
    assert.ok(duct?.description)
    assert.equal(duct!.description.includes('Sample price'), false)
    assert.match(duct!.description, /supply and return ducts/)

    const andre = data.jobs.find((job) => job.id === 'job_andre')
    assert.ok(andre)
    assert.match(andre!.lines[0]?.description ?? '', /coil and condensate drain/)
    const andrePhotos = data.photos.filter((photo) => photo.jobId === 'job_andre')
    assert.ok(andrePhotos.length >= 2)

    const preview = await store.previewDocument('job_andre', 'estimate')
    const text = pdfPlainText(Buffer.from(preview.pdfBase64, 'base64'))
    assert.match(text, /Treat the indoor coil and condensate drain/)
    assert.match(text, /PHOTOS/)
    assert.match(text, /Coil BEFORE/)
    assert.match(text, /Coil AFTER/)
    assert.ok(preview.labels.includes('Coil BEFORE'))
    assert.ok(preview.document.lines[0]?.description.includes('condensate drain'))
    assert.ok(preview.document.photos.length >= 2)
    assert.ok(preview.document.photos[0]?.dataUrl.startsWith('data:image/jpeg'))

    const customer = data.customers.find((entry) => entry.id === andre!.customerId)
    assert.ok(customer)
    // Bootstrap now sends photo links, so build the signing payload from the stored photos, as the server does.
    const stored = JSON.parse(readFileSync(path.join(dir, 'store.json'), 'utf8')) as typeof data
    const payload = estimateCreatePayload(stored.photos ? stored : data, andre!, customer!)
    assert.equal(payload.line_items[0]?.description, 'AC disinfection')
    assert.match(payload.line_items[0]?.explanation ?? '', /condensate drain/)
    assert.ok(payload.photos.length >= 2)
    assert.equal(payload.photos[0]?.content_type, 'image/jpeg')
    assert.ok((payload.photos[0]?.data_base64 ?? '').length > 100)
    assert.match(payload.photos[0]?.caption ?? '', /BEFORE|AFTER/)

    const built = await buildJobDocument(stored.photos ? stored : data, andre!, 'estimate')
    assert.ok(built.document.photos.length >= 2)
  })

  test('an older sample store gets the missing demo photos and full descriptions', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-estimate-backfill-'))
    const file = path.join(dir, 'store.json')
    const fresh = new Store(file)
    const data = await fresh.bootstrap()
    data.photos = data.photos.filter((photo) => photo.jobId === 'job_ivy')
    for (const item of data.catalog) {
      if (item.id === 'cat_ac') item.description = 'Coil and drain treatment. Sample price.'
    }
    const andre = data.jobs.find((job) => job.id === 'job_andre')
    if (andre?.lines[0]) andre.lines[0].description = 'Coil and drain treatment. Sample price.'
    writeFileSync(file, JSON.stringify(data))

    const reopened = new Store(file)
    const again = await reopened.bootstrap()
    assert.ok(again.photos.some((photo) => photo.id === 'photo_andre_coil_before'))
    assert.match(again.catalog.find((item) => item.id === 'cat_ac')?.description ?? '', /condensate drain/)
    assert.match(again.jobs.find((job) => job.id === 'job_andre')?.lines[0]?.description ?? '', /condensate drain/)
    assert.equal(refreshSampleEstimateContent(again), false)
  })
})
