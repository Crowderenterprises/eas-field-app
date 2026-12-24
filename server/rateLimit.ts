type Bucket = { failures: number; resetAt: number }

const buckets = new Map<string, Bucket>()
const WINDOW_MS = 15 * 60 * 1000
const MAX_FAILURES = 5

export function loginKey(ip: string, username: string) {
  return `${ip}|${username.trim().toLowerCase()}`
}

export function loginBlocked(key: string, now = Date.now()) {
  const bucket = buckets.get(key)
  if (!bucket) return false
  if (bucket.resetAt <= now) {
    buckets.delete(key)
    return false
  }
  return bucket.failures >= MAX_FAILURES
}

export function noteLoginFailure(key: string, now = Date.now()) {
  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { failures: 1, resetAt: now + WINDOW_MS })
    return
  }
  bucket.failures += 1
}

export function clearLoginFailures(key: string) {
  buckets.delete(key)
}

export function resetLoginLimits() {
  buckets.clear()
}
