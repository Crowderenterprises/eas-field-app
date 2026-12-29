import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

const page = readFileSync(new URL('../src/changeOrder.tsx', import.meta.url), 'utf8')

describe('estimate price book dropdown', () => {
  test('the estimate items page uses one grouped dropdown instead of a list of price book buttons', () => {
    assert.match(page, /data-testid="price-book-select"/)
    assert.match(page, /<optgroup key=\{category\} label=\{category\}>/)
    assert.match(page, /Custom item \(manual\)/)
    assert.match(page, /\{item\.name\} · \{money\(item\.price\)\}/)
    assert.equal(page.includes('open-price-book'), false)
    assert.equal(page.includes('Hide price book'), false)
    assert.match(page, /if \(item\) addCatalog\(item\)/)
    assert.match(page, /customOpen && <form/)
    assert.match(page, /Add-ons you might offer/)
    assert.match(page, /QuantityField/)
    assert.match(page, /PriceField/)
  })

  test('dispatcher data still zeroes catalog prices', () => {
    const scope = readFileSync(new URL('../server/dispatchScope.ts', import.meta.url), 'utf8')
    assert.match(scope, /catalog: data\.catalog\.map\(\(item\) => \(\{ \.\.\.item, price: 0 \}\)\)/)
  })
})
