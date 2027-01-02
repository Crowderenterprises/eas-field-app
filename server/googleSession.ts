import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export type GoogleSessionClaims = {
  email: string
  role: string
  exp: number
  nonce: string
}

const PREFIX = 'eas1'
const LIFETIME_SEC = 12 * 60 * 60

export function signGoogleSession(email: string, role: string, secret: string, now = Date.now()): string {
  const claims: GoogleSessionClaims = {
    email: email.trim().toLowerCase(),
    role,
    exp: Math.floor(now / 1000) + LIFETIME_SEC,
    nonce: randomBytes(8).toString('hex'),
  }
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const signature = createHmac('sha256', secret).update(`${PREFIX}.${body}`).digest('base64url')
  return `${PREFIX}.${body}.${signature}`
}

export function readGoogleSession(token: string, secret: string, now = Date.now()): GoogleSessionClaims | null {
  if (!token || !secret || token.length > 8000) return null
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== PREFIX) return null
  const expected = createHmac('sha256', secret).update(`${PREFIX}.${parts[1]}`).digest()
  let actual: Buffer
  try {
    actual = Buffer.from(parts[2], 'base64url')
  } catch {
    return null
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Partial<GoogleSessionClaims>
    const email = String(claims.email ?? '').trim().toLowerCase()
    const role = String(claims.role ?? '')
    const exp = Number(claims.exp)
    const nonce = typeof claims.nonce === 'string' ? claims.nonce : ''
    if (!email.includes('@') || !role || !Number.isFinite(exp) || exp * 1000 <= now) return null
    return { email, role, exp, nonce }
  } catch {
    return null
  }
}
