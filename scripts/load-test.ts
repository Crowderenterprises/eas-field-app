/**
 * Simulated crew load against a running field app.
 * Default: 25 workers + 1 office for 5 minutes.
 *
 *   BASE_URL=http://127.0.0.1:3000 LOAD_SECONDS=300 npx tsx scripts/load-test.ts
 */
const base = (process.env.BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '')
const seconds = Number(process.env.LOAD_SECONDS ?? 300)
const workers = Number(process.env.LOAD_WORKERS ?? 25)
const techIds = ['tech_marcus', 'tech_alicia', 'tech_devin']

type Sample = { ok: boolean; ms: number; status: number }

const samples: Sample[] = []

async function hit(path: string, init?: RequestInit) {
  const started = performance.now()
  try {
    const res = await fetch(`${base}${path}`, init)
    await res.arrayBuffer()
    samples.push({ ok: res.ok, ms: performance.now() - started, status: res.status })
  } catch {
    samples.push({ ok: false, ms: performance.now() - started, status: 0 })
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function workerLoop(index: number, until: number) {
  const techId = techIds[index % techIds.length]
  const jobs = ['job_jordan', 'job_priya', 'job_andre', 'job_camila', 'job_helen']
  let step = 0
  while (Date.now() < until) {
    const jobId = jobs[(index + step) % jobs.length]
    await hit('/api/bootstrap', { headers: { 'x-demo-role': 'technician' } })
    await hit(`/api/jobs/${jobId}/status`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-demo-role': 'technician' },
      body: JSON.stringify({ status: step % 2 === 0 ? 'on_my_way' : 'started' }),
    })
    await hit('/api/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-demo-role': 'technician' },
      body: JSON.stringify({
        jobId,
        authorName: techId,
        authorRole: 'technician',
        body: `Load test note ${index}-${step}. Sample only.`,
      }),
    })
    step += 1
    await sleep(200)
  }
}

async function officeLoop(until: number) {
  let step = 0
  while (Date.now() < until) {
    await hit('/api/bootstrap', { headers: { 'x-demo-role': 'owner' } })
    await hit('/api/jobs/job_malik', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-demo-role': 'owner' },
      body: JSON.stringify({ officeNotes: `Office load note ${step}. Sample only.` }),
    })
    await hit('/api/crm/dry-run', { headers: { 'x-demo-role': 'owner' } })
    step += 1
    await sleep(250)
  }
}

function percentile(values: number[], p: number) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]
}

const health = await fetch(`${base}/api/health`)
if (!health.ok) {
  console.error(`Health check failed: ${health.status}`)
  process.exit(1)
}

const started = Date.now()
const until = started + seconds * 1000
await Promise.all([
  ...Array.from({ length: workers }, (_, index) => workerLoop(index, until)),
  officeLoop(until),
])
const elapsed = (Date.now() - started) / 1000
const ok = samples.filter((sample) => sample.ok)
const failed = samples.length - ok.length
const latencies = samples.map((sample) => sample.ms)
const report = {
  base,
  workers,
  office: 1,
  seconds: elapsed,
  requests: samples.length,
  ok: ok.length,
  failed,
  errorRate: samples.length ? failed / samples.length : 0,
  rps: samples.length / elapsed,
  p50Ms: percentile(latencies, 50),
  p95Ms: percentile(latencies, 95),
  p99Ms: percentile(latencies, 99),
  maxMs: latencies.length ? Math.max(...latencies) : 0,
}
console.log(JSON.stringify(report, null, 2))
if (failed > 0) process.exitCode = 1
