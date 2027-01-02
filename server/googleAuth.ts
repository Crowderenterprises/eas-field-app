import { createPublicKey, createVerify } from 'node:crypto'
import { AccessError } from './access.ts'

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token'
const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs'

export type GoogleProfile = {
  email: string
  name: string
  sub: string
}

export function googleAllowedEmails(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...(env.GOOGLE_ALLOWED_EMAILS ?? '').split(','), env.DISPATCHER_GOOGLE_EMAIL ?? '']
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
}

export function dispatcherGoogleEmail(env: NodeJS.ProcessEnv = process.env) {
  return (env.DISPATCHER_GOOGLE_EMAIL ?? '').trim().toLowerCase()
}

export function googleStartUrl(input: { clientId: string; redirectUri: string; state: string }) {
  const url = new URL(GOOGLE_AUTH)
  url.searchParams.set('client_id', input.clientId)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', 'openid email profile')
  url.searchParams.set('state', input.state)
  url.searchParams.set('prompt', 'select_account')
  return url.toString()
}

export async function finishGoogleLogin(
  code: string,
  redirectUri: string,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<GoogleProfile> {
  const clientId = env.GOOGLE_CLIENT_ID?.trim() ?? ''
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? ''
  if (!clientId || !clientSecret) throw new AccessError(503, 'Google sign-in is not set up.')
  const tokenResponse = await fetchImpl(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  })
  if (!tokenResponse.ok) throw new AccessError(401, 'Google did not accept that sign-in.')
  const tokenBody = await tokenResponse.json() as { id_token?: string }
  if (!tokenBody.id_token) throw new AccessError(401, 'Google did not return a sign-in token.')
  return verifyGoogleIdToken(tokenBody.id_token, clientId, fetchImpl)
}

export async function verifyGoogleIdToken(
  token: string,
  clientId: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<GoogleProfile> {
  const parts = token.split('.')
  if (parts.length !== 3) throw new AccessError(401, 'Google sign-in token is not valid.')
  let header: { alg?: string; kid?: string }
  let claims: Record<string, unknown>
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { alg?: string; kid?: string }
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>
  } catch {
    throw new AccessError(401, 'Google sign-in token is not valid.')
  }
  if (header.alg !== 'RS256') throw new AccessError(401, 'Google sign-in token is not valid.')
  const keysResponse = await fetchImpl(GOOGLE_JWKS)
  if (!keysResponse.ok) throw new AccessError(401, 'Google sign-in keys could not be read.')
  const keysBody = await keysResponse.json() as { keys?: Array<Record<string, unknown>> }
  const jwk = (keysBody.keys ?? []).find((key) => key.kty === 'RSA' && (!header.kid || key.kid === header.kid))
  if (!jwk) throw new AccessError(401, 'Google sign-in key was not found.')
  const key = createPublicKey({ key: jwk as never, format: 'jwk' })
  const valid = createVerify('RSA-SHA256').update(`${parts[0]}.${parts[1]}`).verify(key, Buffer.from(parts[2], 'base64url'))
  if (!valid) throw new AccessError(401, 'Google sign-in token is not valid.')
  const issuer = String(claims.iss ?? '')
  if (issuer !== 'https://accounts.google.com' && issuer !== 'accounts.google.com') {
    throw new AccessError(401, 'Google sign-in token is from the wrong issuer.')
  }
  if (claims.aud !== clientId) throw new AccessError(401, 'Google sign-in token is for a different app.')
  const expires = Number(claims.exp)
  if (!Number.isFinite(expires) || expires * 1000 <= Date.now()) throw new AccessError(401, 'Google sign-in token has expired.')
  if (claims.email_verified !== true && claims.email_verified !== 'true') {
    throw new AccessError(401, 'That Google account email is not verified.')
  }
  const email = String(claims.email ?? '').trim().toLowerCase()
  if (!email.includes('@')) throw new AccessError(401, 'Google did not return an email.')
  return {
    email,
    name: typeof claims.name === 'string' ? claims.name : '',
    sub: String(claims.sub ?? ''),
  }
}
