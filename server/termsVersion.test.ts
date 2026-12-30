import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { renderDocumentPdf, type DocumentPdfInput } from './estimatePdf.ts'
import { buildJobDocument } from './highlevelSend.ts'
import { Store } from './store.ts'
import { TERMS_LEGACY, TERMS_V6 } from '../shared/estimateTerms.ts'
import { PAYMENT_POLICY } from '../shared/brand.ts'
import { payPageFooter } from '../shared/payMethods.ts'

const root = path.dirname(fileURLToPath(import.meta.url))

function layoutText(pdf: Buffer) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'eas-terms-')), 'doc.pdf')
  writeFileSync(file, pdf)
  const result = spawnSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}

const base: DocumentPdfInput = {
  kind: 'estimate',
  number: 'EAS-9001',
  customerName: 'Sample Customer',
  customerPhone: '(404) 555-0100',
  serviceAddress: '1 Sample St, Atlanta, GA 30303',
  issuedDate: '2026-12-20',
  validUntil: '2027-01-19',
  lines: [{ name: 'Air duct cleaning', description: 'Clean supply and return ducts.', quantity: 1, price: 399 }],
  subtotal: 399,
  surcharge: 0,
  total: 399,
  paid: false,
  payments: [],
  signatureName: '',
  signaturePng: null,
  signedAt: null,
  photos: [],
}

describe('v6 terms and documents signed before v6', { concurrency: false }, () => {
  test('legacy terms are the seven earlier terms, word for word', () => {
    assert.deepEqual(TERMS_LEGACY.map((term) => term.title), ['Work and price', 'Payment', 'Timing', 'Photos', 'Conditions and liability', 'Contact us first', 'E-signature and e-delivery'])
    assert.equal(TERMS_V6.length, 11)
    assert.equal(TERMS_V6[10]?.title, 'E-signature and e-delivery')
  })

  test('an unsigned estimate PDF shows v6 with the consent pointing to term 11', async () => {
    const text = layoutText(await renderDocumentPdf(base))
    assert.match(text, /1\. Scope and changes\./)
    assert.match(text, /consent in term 11/)
    assert.match(text, /these terms \(v6\)/)
    assert.doesNotMatch(text, /Work and price/)
  })

  test('an estimate signed under v6 shows v6', async () => {
    const text = layoutText(await renderDocumentPdf({ ...base, signatureName: 'Sample Customer', signedAt: '2026-12-30T15:00:00.000Z', termsVersion: 'v6' }))
    assert.match(text, /1\. Scope and changes\./)
    assert.match(text, /these terms \(v6\)/)
  })

  test('an estimate signed before v6 keeps the earlier terms and layout', async () => {
    const input = { ...base, signatureName: 'Sample Customer', signedAt: '2026-12-20T15:00:00.000Z' }
    const pdf = await renderDocumentPdf(input)
    const text = layoutText(pdf)
    assert.match(text, /1\. Work and price/)
    assert.match(text, /consent in term 7/)
    assert.match(text, /By signing, I accept this Estimate\/Invoice and these terms\./)
    assert.doesNotMatch(text, /Scope and changes/)
    assert.doesNotMatch(text, /\(v6\)/)
    if (process.env.V6_SAMPLE_DIR) {
      writeFileSync(path.join(process.env.V6_SAMPLE_DIR, 'field-signed-before-v6-legacy.pdf'), pdf)
      writeFileSync(path.join(process.env.V6_SAMPLE_DIR, 'field-unsigned-v6.pdf'), await renderDocumentPdf(base))
    }
  })

  test('signing in the field app stamps v6, and jobs signed earlier stay on the earlier terms', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-terms-store-'))
    const file = path.join(dir, 'store.json')
    const store = new Store(file)
    const data = await store.bootstrap()
    const andre = data.jobs.find((job) => job.id === 'job_andre')!
    assert.ok(andre)
    const before = await store.previewDocument('job_andre', 'estimate')
    assert.equal((before.document as { termsVersion?: string }).termsVersion, 'v6')

    // Simulate a job signed before v6: signed, with no stored terms version.
    const stored = JSON.parse(readFileSync(file, 'utf8')) as typeof data
    const job = stored.jobs.find((entry) => entry.id === 'job_andre')!
    job.paySignName = 'Andre Mitchell'
    job.paySignedAt = '2026-12-20T15:00:00.000Z'
    job.paySignDataUrl = ''
    delete job.termsVersion
    for (const estimate of stored.estimates) if (estimate.jobId === job.id) { estimate.status = 'signed'; estimate.signatureName = 'Andre Mitchell'; estimate.signedAt = job.paySignedAt; delete estimate.termsVersion }
    writeFileSync(file, JSON.stringify(stored))
    const reopened = new Store(file)
    await reopened.bootstrap()
    const built = await reopened.previewDocument('job_andre', 'estimate')
    assert.equal((built.document as { termsVersion?: string }).termsVersion, 'legacy')
    const invoice = await buildJobDocument(JSON.parse(readFileSync(file, 'utf8')), job, 'invoice', undefined, undefined, { localOnly: true })
    assert.equal((invoice.document as { termsVersion?: string }).termsVersion, 'legacy')
    assert.match(layoutText(Buffer.from(built.pdfBase64, 'base64')), /1\. Work and price/)
  })

  test('customer payment text no longer mentions checks', () => {
    assert.doesNotMatch(PAYMENT_POLICY, /check/i)
    for (const input of [{ mode: 'stripe_live' }, { mode: 'stripe_test' }, {}]) assert.doesNotMatch(payPageFooter(input), /check/i)
    const sheet = readFileSync(path.join(root, '../src/estimateSheet.tsx'), 'utf8')
    assert.doesNotMatch(sheet, /checks are not accepted/i)
  })
})

describe('terms version stamped at signing', { concurrency: false }, () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

  test('a signature saved in the field app is stamped v6', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-terms-sign-'))
    const file = path.join(dir, 'store.json')
    const store = new Store(file)
    await store.bootstrap()
    await store.signJob('job_ivy', { signatureName: 'Ivy Sample', signatureDataUrl: png })
    const stored = JSON.parse(readFileSync(file, 'utf8')) as { jobs: { id: string; termsVersion?: string }[] }
    assert.equal(stored.jobs.find((job) => job.id === 'job_ivy')?.termsVersion, 'v6')
    const preview = await store.previewDocument('job_ivy', 'estimate')
    assert.equal((preview.document as { termsVersion?: string }).termsVersion, 'v6')
  })

  test('a remote signature takes the terms version reported by the estimates site', async () => {
    for (const [reported, expected] of [['v6', 'v6'], ['legacy', 'legacy'], [null, 'legacy']] as const) {
      const dir = mkdtempSync(path.join(tmpdir(), 'eas-terms-remote-'))
      const file = path.join(dir, 'store.json')
      const store = new Store(file)
      const data = await store.bootstrap()
      const job = data.jobs.find((entry) => entry.id === 'job_ivy')!
      job.estimateSignToken = 'tok_ivy'
      job.estimateRemoteNumber = 'EAS-20261229-777'
      writeFileSync(file, JSON.stringify(data))
      const reopened = new Store(file)
      await reopened.bootstrap()
      const fakeFetch = (async () => new Response(JSON.stringify({ status: 'approved', signed_at: '2026-12-30T15:00:00.000Z', signer_name: 'Ivy Sample', signer_ip: '', terms_version: reported }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
      const previous = { key: process.env.EAS_ESTIMATES_API_KEY }
      process.env.EAS_ESTIMATES_API_KEY = 'test-key'
      try {
        await reopened.applySignedEstimate({ token: 'tok_ivy', signerName: 'Ivy Sample', signedAt: '2026-12-30T15:00:00.000Z' }, fakeFetch)
      } finally {
        if (previous.key == null) delete process.env.EAS_ESTIMATES_API_KEY
        else process.env.EAS_ESTIMATES_API_KEY = previous.key
      }
      const stored = JSON.parse(readFileSync(file, 'utf8')) as { jobs: { id: string; termsVersion?: string; paySignName: string }[] }
      const after = stored.jobs.find((entry) => entry.id === 'job_ivy')!
      assert.equal(after.paySignName, 'Ivy Sample')
      assert.equal(after.termsVersion ?? 'legacy', expected, `reported ${reported}`)
      const preview = await reopened.previewDocument('job_ivy', 'estimate')
      assert.equal((preview.document as { termsVersion?: string }).termsVersion, expected, `preview for ${reported}`)
    }
  })
})
