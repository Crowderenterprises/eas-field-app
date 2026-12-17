import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export function hashPassword(password: string, passwordSalt = randomBytes(16).toString('base64url')) {
  const passwordHash = scryptSync(password, passwordSalt, 32).toString('base64url')
  return { passwordSalt, passwordHash }
}

export function passwordMatches(password: string, passwordSalt: string, passwordHash: string) {
  const next = scryptSync(password, passwordSalt, 32)
  const previous = Buffer.from(passwordHash, 'base64url')
  if (next.length !== previous.length) return false
  return timingSafeEqual(next, previous)
}

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('base64url')
}

export function newSessionToken() {
  const token = randomBytes(32).toString('base64url')
  return { token, tokenHash: hashToken(token) }
}
