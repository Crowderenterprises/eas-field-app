import { bootLog } from './bootLog.ts'

type FetchLike = typeof fetch

export class HighLevelError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'HighLevelError'
    this.status = status
  }
}

function retryable(status: number) {
  return status === 429 || status >= 500
}

function retryBaseMs() {
  const raw = Number(process.env.HIGHLEVEL_RETRY_BASE_MS ?? 400)
  return Number.isFinite(raw) && raw >= 0 ? raw : 400
}

function retryDelayMs(attempt: number, response?: Response) {
  const retryAfter = response?.headers.get('retry-after') ?? ''
  if (/^\d+$/.test(retryAfter)) return Math.min(Number(retryAfter) * 1000, 8000)
  return Math.min(retryBaseMs() * 2 ** (attempt - 1), 8000)
}

function sleep(ms: number) {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function highLevelMessage(response: Response): Promise<string> {
  const text = await response.text().catch(() => '')
  if (!text.trim()) return response.statusText || 'no message'
  try {
    const body = JSON.parse(text) as { message?: unknown; msg?: unknown; error?: unknown }
    const message = body.message ?? body.msg ?? body.error
    if (typeof message === 'string' && message.trim()) return message.trim().slice(0, 300)
  } catch {
    // HighLevel sometimes returns plain text.
  }
  return text.trim().slice(0, 300)
}

/** Retry HighLevel reads on 429 and 5xx. The final response is returned for the caller to read. */
export async function highLevelFetch(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  label: string,
): Promise<Response> {
  let lastError: unknown
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetchImpl(url, init)
      if (response.ok || !retryable(response.status) || attempt === 4) return response
      const waitMs = retryDelayMs(attempt, response)
      bootLog('highlevel-retry', { label, status: response.status, attempt, waitMs })
      await response.text().catch(() => '')
      await sleep(waitMs)
    } catch (error) {
      lastError = error
      if (attempt === 4) break
      const waitMs = retryDelayMs(attempt)
      bootLog('highlevel-retry', {
        label,
        status: null,
        attempt,
        waitMs,
        message: error instanceof Error ? error.message : String(error),
      })
      await sleep(waitMs)
    }
  }
  throw lastError instanceof Error ? lastError : new Error('HighLevel request failed.')
}

export async function highLevelFailure(response: Response, label: string): Promise<HighLevelError> {
  const message = await highLevelMessage(response)
  return new HighLevelError(response.status, `${label} returned ${response.status}: ${message}`)
}
