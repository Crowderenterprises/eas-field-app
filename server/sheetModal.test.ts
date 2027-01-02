import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

describe('centered sheet modals', () => {
  test('every popup uses a fixed, centered, scrollable sheet', () => {
    const css = readFileSync(path.join(root, 'src/styles.css'), 'utf8')
    const ui = readFileSync(path.join(root, 'src/ui.tsx'), 'utf8')
    const office = readFileSync(path.join(root, 'src/office.tsx'), 'utf8')
    const customers = readFileSync(path.join(root, 'src/customers.tsx'), 'utf8')
    const job = readFileSync(path.join(root, 'src/job.tsx'), 'utf8')
    const showUp = readFileSync(path.join(root, 'src/showUp.tsx'), 'utf8')
    const extras = readFileSync(path.join(root, 'src/extras.tsx'), 'utf8')

    const back = css.match(/\.sheet-back \{[^}]+\}/)?.[0] ?? ''
    const sheet = css.match(/\.sheet \{[^}]+\}/)?.[0] ?? ''
    const body = css.match(/\.sheet-body \{[^}]+\}/)?.[0] ?? ''

    assert.match(back, /position:\s*fixed/)
    assert.match(back, /align-items:\s*center/)
    assert.match(back, /justify-content:\s*center/)
    assert.match(back, /background:/)
    assert.doesNotMatch(css, /\.sheet-back \{[^}]*align-items:\s*flex-end/)
    assert.doesNotMatch(css, /\.sheet-back \{ align-items: flex-end/)

    assert.match(sheet, /max-height:\s*85vh/)
    assert.match(sheet, /max-height:\s*min\(85dvh,\s*100%\)/)
    assert.match(sheet, /overflow:\s*hidden/)
    assert.match(sheet, /border-radius:\s*20px/)
    assert.doesNotMatch(sheet, /border-radius:\s*20px 20px 0 0/)

    assert.match(body, /overflow-y:\s*auto/)
    assert.match(body, /min-height:\s*0/)

    assert.match(ui, /className="sheet-back"/)
    assert.match(ui, /className="sheet"/)
    assert.match(ui, /className="sheet-body"/)
    assert.match(ui, /createPortal/)
    assert.equal((ui.match(/className="sheet-back"/g) ?? []).length, 2)

    for (const source of [office, customers]) {
      assert.match(source, /<Sheet /)
    }
    // These views show map buttons directly, without a Directions popup.
    const compact = readFileSync(path.join(root, 'src/compactJob.tsx'), 'utf8')
    assert.match(compact, /className="card-directions"/)
    assert.match(compact, /className="dir-grid"/)
    for (const source of [job, showUp, extras]) {
      assert.doesNotMatch(source, /<Sheet title="Directions"/)
      assert.doesNotMatch(source, />Directions<\/button>/)
    }
    assert.match(job, /className="card-directions"/)
    for (const source of [showUp, extras]) {
      assert.match(source, /<CompactJobMaps /)
    }
    for (const source of [office, customers, job, showUp, extras]) {
      assert.doesNotMatch(source, /sheet-back/)
    }
  })
})
