# Load test

Local run against Postgres on this machine. The sample demo stayed the default. Nothing was sent to HighLevel or Google, and no card was charged.

## Setup

- Server: one Node process, `DATABASE_URL` pointed at a local Postgres database.
- Clients: 25 simulated workers plus 1 office client.
- Duration: 5 minutes (`LOAD_SECONDS=300`).
- Each worker repeatedly loaded the board, changed a job status, and added a sample note.
- The office client loaded the board, updated one job note, and opened the CRM dry-run.

Command:

```bash
BASE_URL=http://127.0.0.1:3011 LOAD_SECONDS=300 LOAD_WORKERS=25 npx tsx scripts/load-test.ts
```

## Results

| Measure | Result |
| --- | --- |
| Elapsed | 303.3 seconds |
| Requests | 9,906 |
| Successful | 9,906 |
| Failed | 0 |
| Error rate | 0% |
| Throughput | 32.7 requests/second |
| Latency p50 | 751 ms |
| Latency p95 | 1,380 ms |
| Latency p99 | 1,438 ms |
| Latency max | 1,494 ms |

After the run, Postgres held one document at version 6,481, with 18 jobs and 3,180 sample notes. The office note on the unassigned job was still present.

## What this means

The local Postgres path handled 25 workers and the office for 5 minutes with no failed requests. Saves are serialized and each save rewrites the whole document, so latency rises while many people write at once. A small crew is the intended size. This run does not approve a paid database or a larger Render plan.
