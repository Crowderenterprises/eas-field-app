import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activityRows, plainTimestamps } from '../shared/activityFeed.ts'

// Screenshot from Mr. Crowder's phone, stored oldest first (as the server stores it).
const stored = [
  { id: 'a1', jobId: 'job_7a204747', text: 'Held for CRM: Review request sent ✓ text and email Waiting to send to HighLevel. No customer text or email was sent.', createdAt: '2026-12-28T06:40:00.000Z' },
  { id: 'a2', jobId: 'job_7a204747', text: 'CRM note: Review request sent ✓ text and email Sent to HighLevel. No customer text or email was sent.', createdAt: '2026-12-28T06:40:02.000Z' },
  { id: 'a3', jobId: 'job_7a204747', text: 'Texted', createdAt: '2026-12-28T06:50:00.000Z' },
  { id: 'a4', jobId: 'job_7a204747', text: 'Emailed', createdAt: '2026-12-28T06:50:00.000Z' },
  { id: 'a5', jobId: 'job_7a204747', text: 'Held for CRM: On my way. Texted. Emailed. Waiting to send to HighLevel. No customer text or email was sent.', createdAt: '2026-12-28T06:50:01.000Z' },
  { id: 'a6', jobId: 'job_7a204747', text: 'CRM note: On my way. Texted. Emailed. Sent to HighLevel. No customer text or email was sent.', createdAt: '2026-12-28T06:50:03.000Z' },
  { id: 'a7', jobId: 'job_7a204747', text: 'Job started at 2026-12-28T06:56:04.435Z.', createdAt: '2026-12-28T06:56:04.435Z' },
  { id: 'a8', jobId: 'job_7a204747', text: 'Held for CRM: Job started at 2026-12-28T06:56:04.435Z. Waiting to send to HighLevel. No customer text or email was sent.', createdAt: '2026-12-28T06:56:04.435Z' },
  { id: 'a9', jobId: 'job_7a204747', text: 'CRM note: Job started at 2026-12-28T06:56:04.435Z. Sent to HighLevel. No customer text or email was sent.', createdAt: '2026-12-28T06:56:06.000Z' },
  { id: 'a10', jobId: 'job_7a204747', text: 'Estimate signing link sent by text and email.', createdAt: '2026-12-28T06:58:00.000Z' },
  { id: 'a11', jobId: 'job_7a204747', text: 'Customer signed the service agreement as Ju.', createdAt: '2026-12-28T07:00:00.000Z' },
  { id: 'a12', jobId: 'job_7a204747', text: 'Pay link texted from (470) 470-4078.', createdAt: '2026-12-28T07:10:00.000Z' },
  { id: 'old', jobId: 'job_7a204747', text: 'Job created in the demo.', createdAt: '2026-12-27T15:00:00.000Z' },
  // 11:30 PM ET on Dec 27 is 04:30Z Dec 28: still yesterday in Eastern time.
  { id: 'late', jobId: 'job_7a204747', text: 'Late note.', createdAt: '2026-12-28T04:30:00.000Z' },
]

test('activity shows newest first with Eastern times and plain wording', () => {
  const rows = activityRows(stored, '2026-12-28')
  const today = rows.filter((row) => row.today)
  assert.deepEqual(today.map((row) => row.text), [
    'Pay link texted from (470) 470-4078.',
    'Customer signed the service agreement as Ju.',
    'Estimate signing link sent by text and email.',
    'Note saved in CRM: Job started at 1:56 AM.',
    'Job started at 1:56 AM.',
    'Note saved in CRM: On my way. Texted. Emailed.',
    'On my way sent by text and email',
    'Note saved in CRM: Review request sent ✓ text and email.',
  ])
  assert.equal(today[3].time, '1:56 AM')
  assert.equal(today[0].time, '2:10 AM')
  for (const row of rows) {
    assert.doesNotMatch(row.text, /\d{4}-\d{2}-\d{2}T/)
    assert.doesNotMatch(row.text, /No customer text or email was sent/)
    assert.doesNotMatch(row.text, /^Held for CRM/)
  }
})

test('only the Eastern calendar day counts as today; earlier rows stay available', () => {
  const rows = activityRows(stored, '2026-12-28')
  const earlier = rows.filter((row) => !row.today)
  assert.deepEqual(earlier.map((row) => row.id), ['late', 'old'])
  assert.equal(earlier[0].day, '2026-12-27')
  assert.equal(earlier[0].time, '11:30 PM')
  assert.equal(rows.length, 10)
})

test('a held CRM line stays visible while it is still waiting or failed', () => {
  const rows = activityRows([
    { id: 'h1', jobId: 'j', text: 'Held for CRM: On my way. Texted. Waiting to send to HighLevel. No customer text or email was sent.', createdAt: '2026-12-28T14:00:00.000Z' },
    { id: 'h2', jobId: 'j', text: 'Held for CRM: Job started. Not sent. No customer text or email was sent.', createdAt: '2026-12-28T14:05:00.000Z' },
    { id: 'h3', jobId: 'other', text: 'CRM note: On my way. Texted. Sent to HighLevel.', createdAt: '2026-12-28T14:06:00.000Z' },
  ], '2026-12-28')
  assert.deepEqual(rows.map((row) => row.text), [
    'Note saved in CRM: On my way. Texted.',
    'CRM note not saved: Job started.',
    'Waiting to save in the CRM: On my way. Texted.',
  ])
})

test('on my way channel lines explain what was not sent', () => {
  const rows = activityRows([
    { id: 'c1', jobId: 'j', text: 'Texted', createdAt: '2026-12-28T14:00:00.000Z' },
    { id: 'c2', jobId: 'j', text: 'Not emailed. No email on file.', createdAt: '2026-12-28T14:00:00.000Z' },
    { id: 'c3', jobId: 'j', text: 'Not texted. Do not text.', createdAt: '2026-12-28T15:00:00.000Z' },
    { id: 'c4', jobId: 'j', text: 'Not emailed. Do not text.', createdAt: '2026-12-28T15:00:00.000Z' },
  ], '2026-12-28')
  assert.deepEqual(rows.map((row) => row.text), [
    'On my way: text not sent (Do not text); email not sent (Do not text)',
    'On my way sent by text; email not sent (No email on file)',
  ])
})

test('plain timestamps convert to Eastern time', () => {
  assert.equal(plainTimestamps('Job started at 2026-12-28T06:56:04.435Z.'), 'Job started at 1:56 AM.')
})
