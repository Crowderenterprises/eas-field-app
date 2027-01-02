import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import bcrypt from 'bcryptjs'

export function hashPassword(password: string) {
  return { passwordSalt: '', passwordHash: bcrypt.hashSync(password, 10) }
}

export function passwordMatches(password: string, passwordSalt: string, passwordHash: string) {
  if (passwordHash.startsWith('$2')) return bcrypt.compareSync(password, passwordHash)
  const next = scryptSync(password, passwordSalt, 32)
  const previous = Buffer.from(passwordHash, 'base64url')
  if (next.length !== previous.length) return false
  return timingSafeEqual(next, previous)
}

export function passwordNeedsRehash(passwordHash: string) {
  return !passwordHash.startsWith('$2')
}

export function hashToken(token: string) {
  const secret = process.env.SESSION_SECRET?.trim()
  if (secret) return createHmac('sha256', secret).update(token).digest('base64url')
  return createHash('sha256').update(token).digest('base64url')
}

export function newSessionToken() {
  const token = randomBytes(32).toString('base64url')
  return { token, tokenHash: hashToken(token) }
}
