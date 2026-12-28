/**
 * Records GET responses from outside services so slow reads can run on a copy of the data
 * first, and then run again inside the short database lock without calling the network.
 * Only GET requests are recorded. Anything else always goes to the network.
 */
export type SavedResponse = { status: number; body: string; contentType: string | null }

export class OutsideReadMissing extends Error {
  constructor(url: string) {
    super('Outside read was not loaded before saving: ' + url)
  }
}

function getUrl(input: Parameters<typeof fetch>[0], init?: RequestInit): string | null {
  const method = (init?.method ?? (typeof input === 'object' && input !== null && 'method' in input ? (input as Request).method : 'GET') ?? 'GET').toUpperCase()
  if (method !== 'GET') return null
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url
}

function replay(saved: SavedResponse): Response {
  const noBody = saved.status === 204 || saved.status === 205 || saved.status === 304
  return new Response(noBody ? null : saved.body, { status: saved.status, headers: saved.contentType ? { 'content-type': saved.contentType } : undefined })
}

export class FetchCache {
  private saved = new Map<string, SavedResponse>()

  constructor(private base: typeof fetch) {}

  /** Fetch that records every GET response. */
  recording(): typeof fetch {
    return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const key = getUrl(input, init)
      if (key && this.saved.has(key)) return replay(this.saved.get(key)!)
      const response = await this.base(input, init)
      if (key) {
        const body = await response.clone().text()
        this.saved.set(key, { status: response.status, body, contentType: response.headers.get('content-type') })
      }
      return response
    }) as typeof fetch
  }

  /** Fetch that only replays recorded GET responses and never touches the network. */
  replaying(): typeof fetch {
    return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const key = getUrl(input, init)
      if (!key) throw new OutsideReadMissing(String(input))
      const hit = this.saved.get(key)
      if (!hit) throw new OutsideReadMissing(key)
      return replay(hit)
    }) as typeof fetch
  }
}
