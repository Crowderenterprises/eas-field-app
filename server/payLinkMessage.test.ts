import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { ZELLE } from '../shared/brand.ts'
import { payLinkAmount, payLinkSms } from '../shared/payLinkMessage.ts'

describe('pay link SMS', () => {
  test('formats the amount, greets a missing name, and includes the EAS code', () => {
    assert.equal(payLinkAmount(478), '$478.00')
    assert.equal(payLinkAmount(69.5), '$69.50')

    const named = payLinkSms({
      customerName: 'Helen Cho',
      amount: 478,
      url: 'https://demo.local/pay/abc',
      jobId: 'job_helen',
    })
    assert.equal(named, [
      'Hi Helen, thanks for choosing Express Air Solutions! Your total is $478.00. Pay by card, Apple Pay, Google Pay or Affirm/Klarna here: https://demo.local/pay/abc',
      `Prefer Zelle? Send to ${ZELLE.tag} (${ZELLE.name}) and put EAS-helen in the memo.`,
      'Questions? Call (470) 470-4078.',
    ].join('\n'))

    const missing = payLinkSms({
      customerName: '   ',
      amount: 69.5,
      url: 'https://demo.local/pay/abc',
      jobId: 'job_helen',
      zelleTag: 'expressairsolutions',
      zelleName: 'CROWDER AIR SOLUTIONS LLC',
    })
    assert.match(missing, /^Hi there, thanks for choosing Express Air Solutions! Your total is \$69\.50\./)
    assert.match(missing, /put EAS-helen in the memo\./)
    assert.equal(missing.includes('enterprisescrowder'), false)

    const custom = payLinkSms({
      customerName: 'Helen Cho',
      amount: 478,
      url: 'https://demo.local/pay/abc',
      jobId: 'job_helen',
      zelleTag: 'crowderzelle',
      zelleName: 'CROWDER AIR SOLUTIONS LLC',
    })
    assert.match(custom, /Send to crowderzelle \(CROWDER AIR SOLUTIONS LLC\)/)

    const blocked = 'enterprisescrowder' + '@gmail.com'
    const cleaned = payLinkSms({
      customerName: 'Helen Cho',
      amount: 478,
      url: 'https://demo.local/pay/abc',
      jobId: 'job_helen',
      zelleTag: blocked,
      zelleName: blocked,
    })
    assert.equal(cleaned.includes(blocked), false)
    assert.match(cleaned, new RegExp(`Send to ${ZELLE.tag} \\(${ZELLE.name}\\)`))
  })
})
