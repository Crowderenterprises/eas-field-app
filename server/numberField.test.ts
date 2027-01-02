import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { commitPrice, commitQuantity, priceDraft, quantityDraft } from '../shared/numberField.ts'

describe('estimate quantity and price fields', () => {
  test('a cleared quantity can stay empty and then become 2', () => {
    const cleared = quantityDraft('')
    assert.equal(cleared, '')
    assert.equal(commitQuantity(cleared), 1)
    const typed = quantityDraft('2')
    assert.equal(typed, '2')
    assert.equal(commitQuantity(typed), 2)
    assert.equal(commitQuantity('0'), 1)
    assert.equal(commitQuantity('1000'), 999)
    assert.equal(priceDraft('12.5'), '12.5')
    assert.equal(priceDraft(''), '')
    assert.equal(commitPrice('', 149), 149)
    assert.equal(commitPrice('69.5', 0), 69.5)
  })
})