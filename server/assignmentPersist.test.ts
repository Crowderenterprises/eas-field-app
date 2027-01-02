import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { CROWDER_HIGHLEVEL_USER_ID, techIdForHighLevelUser } from './officeConfig.ts'
import { createApp } from './app.ts'
import { createSeed } from './seed.ts'
import { Store } from './store.ts'
import type { StoreData } from '../shared/types.ts'

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

function listen(file: string) {
  const { app } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done()))),
      })
    })
  })
}

function pullFetch(events: { id: string; assignedUserId: string; contactId: string }[]) {
  const start = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input)
    if (url.includes('/calendars/events')) {
      const calendarId = new URL(url).searchParams.get('calendarId')
      if (calendarId !== 'CNxLh9BFTMyTKqOI1mZh') return new Response(JSON.stringify({ events: [] }), { status: 200 })
      return new Response(JSON.stringify({
        events: events.map((event) => ({
          id: event.id,
          calendarId,
          contactId: event.contactId,
          assignedUserId: event.assignedUserId,
          startTime: start,
          endTime: start,
          title: event.id,
        })),
      }), { status: 200 })
    }
    const contact = events.find((event) => url.includes(`/contacts/${event.contactId}`))
    if (contact) {
      return new Response(JSON.stringify({ contact: { id: contact.contactId, name: contact.contactId, phone: '4045550199', email: '', tags: [] } }), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  }
  return fetchImpl
}

describe('office assignments survive pull, reboot, and refresh', { concurrency: false }, () => {
  test('Mr. Crowder HighLevel user maps to tech_crowder', () => {
    assert.equal(techIdForHighLevelUser(CROWDER_HIGHLEVEL_USER_ID), 'tech_crowder')
    assert.equal(techIdForHighLevelUser('unmapped-user'), null)
  })

  test('sample techs stay assigned after a HighLevel pull, a reboot, and a refresh', async () => {
    const previous = {
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      OFFICE_CONFIG: process.env.OFFICE_CONFIG,
    }
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    delete process.env.HIGHLEVEL_SEND
    delete process.env.SAMPLE_DATA
    delete process.env.OFFICE_CONFIG
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-assign-sample-'))
    const file = path.join(dir, 'store.json')
    const events = [
      { id: 'appt_marcus', assignedUserId: 'hl-user-nobody', contactId: 'contact_marcus' },
      { id: 'appt_alicia', assignedUserId: 'hl-user-other', contactId: 'contact_alicia' },
    ]
    const store = new Store(file)
    try {
      await store.importHighLevel(pullFetch(events))
      await store.updateJob('job_hl_appt_marcus', { techId: 'tech_marcus' })
      await store.updateJob('job_hl_appt_alicia', { techId: 'tech_alicia' })
      await store.importHighLevel(pullFetch(events))
      const pulled = await store.bootstrap()
      const jobs = pulled.jobs as { id: string; techId: string | null }[]
      assert.equal(jobs.find((job) => job.id === 'job_hl_appt_marcus')?.techId, 'tech_marcus')
      assert.equal(jobs.find((job) => job.id === 'job_hl_appt_alicia')?.techId, 'tech_alicia')
    } finally {
      await store.close()
    }

    const rebooted = new Store(file)
    try {
      const boot = await rebooted.bootstrap()
      const jobs = boot.jobs as { id: string; techId: string | null }[]
      assert.equal(jobs.find((job) => job.id === 'job_hl_appt_marcus')?.techId, 'tech_marcus')
      assert.equal(jobs.find((job) => job.id === 'job_hl_appt_alicia')?.techId, 'tech_alicia')
    } finally {
      await rebooted.close()
    }

    const { port, close } = await listen(file)
    try {
      const refresh = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: { 'x-demo-role': 'owner' } })
      assert.equal(refresh.status, 200)
      const body = await refresh.json() as { jobs: { id: string; techId: string | null }[] }
      assert.equal(body.jobs.find((job) => job.id === 'job_hl_appt_marcus')?.techId, 'tech_marcus')
      assert.equal(body.jobs.find((job) => job.id === 'job_hl_appt_alicia')?.techId, 'tech_alicia')
      const again = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: { 'x-demo-role': 'owner' } })
      const refreshed = await again.json() as { jobs: { id: string; techId: string | null }[] }
      assert.equal(refreshed.jobs.find((job) => job.id === 'job_hl_appt_marcus')?.techId, 'tech_marcus')
      assert.equal(refreshed.jobs.find((job) => job.id === 'job_hl_appt_alicia')?.techId, 'tech_alicia')
    } finally {
      restore(previous)
      await close()
    }
  })

  test('tech_crowder and a second live tech stay assigned when HighLevel users do not map', async () => {
    const previous = {
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      OFFICE_CONFIG: process.env.OFFICE_CONFIG,
    }
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    delete process.env.SAMPLE_DATA
    delete process.env.HIGHLEVEL_SEND
    delete process.env.OFFICE_CONFIG
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-assign-live-'))
    const file = path.join(dir, 'store.json')
    const seeded = new Store(file)
    await seeded.bootstrap()
    await seeded.close()
    const diskSeed = JSON.parse(readFileSync(file, 'utf8')) as StoreData
    diskSeed.techs.push({
      ...diskSeed.techs[0],
      id: 'tech_crowder',
      name: 'Ben',
    })
    writeFileSync(file, JSON.stringify(diskSeed))
    const events = [
      { id: 'appt_ben', assignedUserId: 'hl-unmapped-ben', contactId: 'contact_ben' },
      { id: 'appt_marcus_live', assignedUserId: CROWDER_HIGHLEVEL_USER_ID, contactId: 'contact_marcus_live' },
    ]
    const store = new Store(file)
    try {
      await store.importHighLevel(pullFetch(events))
      await store.updateJob('job_hl_appt_ben', { techId: 'tech_crowder' })
      await store.updateJob('job_hl_appt_marcus_live', { techId: 'tech_marcus' })
      await store.importHighLevel(pullFetch(events))
      const pulled = await store.bootstrap()
      const jobs = pulled.jobs as { id: string; techId: string | null }[]
      assert.equal(jobs.find((job) => job.id === 'job_hl_appt_ben')?.techId, 'tech_crowder')
      assert.equal(jobs.find((job) => job.id === 'job_hl_appt_marcus_live')?.techId, 'tech_marcus')
    } finally {
      await store.close()
    }

    const rebooted = new Store(file)
    try {
      const boot = await rebooted.bootstrap()
      const jobs = boot.jobs as { id: string; techId: string | null }[]
      assert.equal(jobs.find((job) => job.id === 'job_hl_appt_ben')?.techId, 'tech_crowder')
      assert.equal(jobs.find((job) => job.id === 'job_hl_appt_marcus_live')?.techId, 'tech_marcus')
      const disk = JSON.parse(readFileSync(file, 'utf8')) as StoreData
      assert.equal(disk.jobs.find((job) => job.id === 'job_hl_appt_marcus_live')?.techId, 'tech_marcus')
    } finally {
      await rebooted.close()
    }

    const { port, close } = await listen(file)
    try {
      const refresh = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: { 'x-demo-role': 'owner' } })
      assert.equal(refresh.status, 200)
      const body = await refresh.json() as { jobs: { id: string; techId: string | null }[] }
      assert.equal(body.jobs.find((job) => job.id === 'job_hl_appt_ben')?.techId, 'tech_crowder')
      assert.equal(body.jobs.find((job) => job.id === 'job_hl_appt_marcus_live')?.techId, 'tech_marcus')
    } finally {
      restore(previous)
      await close()
    }
  })

  test('a changed HighLevel user that maps to a known tech can move the job', async () => {
    const previous = {
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      OFFICE_CONFIG: process.env.OFFICE_CONFIG,
    }
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    delete process.env.SAMPLE_DATA
    process.env.OFFICE_CONFIG = JSON.stringify({
      techs: [
        { id: 'tech_crowder', name: 'Ben', highlevelUserId: CROWDER_HIGHLEVEL_USER_ID },
        { id: 'tech_marcus', name: 'Marcus Hale', highlevelUserId: 'hl-marcus' },
      ],
    })
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-assign-move-'))
    const file = path.join(dir, 'store.json')
    const live = createSeed('2026-12-27')
    live.techs.push({ ...live.techs[0], id: 'tech_crowder', name: 'Ben' })
    writeFileSync(file, JSON.stringify(live))
    const store = new Store(file)
    try {
      await store.importHighLevel(pullFetch([{ id: 'appt_move', assignedUserId: CROWDER_HIGHLEVEL_USER_ID, contactId: 'contact_move' }]))
      await store.updateJob('job_hl_appt_move', { techId: 'tech_crowder' })
      await store.importHighLevel(pullFetch([{ id: 'appt_move', assignedUserId: 'hl-marcus', contactId: 'contact_move' }]))
      const boot = await store.bootstrap()
      const job = (boot.jobs as { id: string; techId: string | null }[]).find((entry) => entry.id === 'job_hl_appt_move')
      assert.equal(job?.techId, 'tech_marcus')
    } finally {
      await store.close()
      restore(previous)
    }
  })
})
