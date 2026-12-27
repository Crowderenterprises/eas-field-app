import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { zelleQrUrl, zelleReceivedMessage, zelleSendMessage, zelleSteps } from '../shared/zelleMessage.ts'

describe('Zelle messages', () => {
  test('the send text lists the numbered steps on separate lines', () => {
    const message = zelleSendMessage({
      customerName: 'Helen Cho',
      amount: 478,
      jobId: 'job_helen',
    })
    assert.equal(message, [
      'Hi Helen,',
      '1. Open your bank app and choose Zelle.',
      '2. Send to: expressairsolutions',
      '3. Check the name says CROWDER AIR SOLUTIONS LLC.',
      '4. Amount: $478.00',
      '5. Memo: EAS-helen',
      'Or scan this QR code in your bank app.',
      'Questions? Call (470) 470-4078.',
    ].join('\n'))
    assert.equal(message.includes('enterprisescrowder'), false)
    assert.equal(message.includes('gmail.com'), false)
  })

  test('the on-screen steps match the text, and a missing name uses Hi there', () => {
    assert.deepEqual(zelleSteps({ amount: 69.5, jobId: 'job_ivy' }), [
      '1. Open your bank app and choose Zelle.',
      '2. Send to: expressairsolutions',
      '3. Check the name says CROWDER AIR SOLUTIONS LLC.',
      '4. Amount: $69.50',
      '5. Memo: EAS-ivy',
    ])
    assert.match(zelleSendMessage({ customerName: '  ', amount: 69.5, jobId: 'job_ivy' }), /^Hi there,\n1\. Open your bank app/)
  })

  test('the received text confirms the amount', () => {
    assert.equal(
      zelleReceivedMessage({ customerName: 'Helen Cho', amount: 478 }),
      'Hi Helen, we received your Zelle payment of $478.00. Thank you for choosing Express Air Solutions! Questions? Call (470) 470-4078.',
    )
    assert.match(zelleReceivedMessage({ customerName: '', amount: 10 }), /^Hi there, we received your Zelle payment of \$10\.00\./)
  })

  test('the QR attachment is the public app image', () => {
    assert.equal(zelleQrUrl('https://field.example'), 'https://field.example/zelle-qr.png')
  })
})
