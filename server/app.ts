import { createHash, timingSafeEqual } from 'node:crypto'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express, { type NextFunction, type Request, type Response } from 'express'
import { AccessError, authPlan, bearerToken, currentViewer, isOfficeRole, rejectPassword, runAs, verifyAccessToken, type Viewer } from './access.ts'
import { INTEGRATIONS } from './adapters.ts'
import { readiness } from './readiness.ts'
import { verifyStripeWebhook } from './stripeCheckout.ts'
import { clearLoginFailures, loginBlocked, loginKey, noteLoginFailure } from './rateLimit.ts'
import { signedInHome, signedOutPath } from '../shared/signIn.ts'
import { hidePartnerFromTech, scrubPartnerText } from '../shared/partnerPrivacy.ts'
import { stripHomeAddress, stripHomeKeys } from '../shared/homePrivacy.ts'
import { dispatcherMayCall, dispatcherMayOpenPage, stripMoney } from './dispatchScope.ts'
import { HttpError, Store } from './store.ts'
import { lookupGeocode, lookupRoute } from './routeLookup.ts'
import { liveLocationsFor, registerLocationRoutes } from './locations.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function asyncRoute(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next)
  }
}

function publicOrigin(req: Request): string {
  const forwarded = req.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const proto = forwarded || req.protocol || 'https'
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0]?.trim()
  if ((proto !== 'http' && proto !== 'https') || !/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) {
    throw new HttpError(400, 'Could not build the return link.')
  }
  return `${proto}://${host}`
}

export function appBaseUrl(req: Request): string {
  const configured = process.env.APP_BASE_URL?.trim()
  if (configured) {
    let url: URL
    try {
      url = new URL(configured)
    } catch {
      throw new HttpError(500, 'APP_BASE_URL needs to be a full http or https address.')
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || (url.pathname !== '/' && url.pathname !== '')) {
      throw new HttpError(500, 'APP_BASE_URL needs to be a full http or https address.')
    }
    return url.origin
  }
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0]?.trim().toLowerCase()
  if (host === 'eas-field-app.onrender.com') return 'https://eas-field-app.onrender.com'
  return publicOrigin(req)
}

function cookieValue(req: Request, name: string) {
  const raw = req.headers.cookie ?? ''
  for (const part of raw.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return decodeURIComponent(rest.join('='))
  }
  return ''
}

function cookieSecure(req: Request) {
  const forwarded = req.get('x-forwarded-proto')?.split(',')[0]?.trim()
  return req.secure || forwarded === 'https'
}

function sessionCookie(req: Request, token: string) {
  return `eas_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200${cookieSecure(req) ? '; Secure' : ''}`
}

function clearedAuthCookies(req: Request) {
  const tail = `HttpOnly; SameSite=Lax; Path=/; Max-Age=0${cookieSecure(req) ? '; Secure' : ''}`
  return [`eas_session=; ${tail}`, `eas_google_state=; ${tail}`]
}

function requestToken(req: Request) {
  return bearerToken(req) || cookieValue(req, 'eas_session')
}

function logoutTarget() {
  return `${signedOutPath(authPlan().mode)}?signedout=1`
}

function demoViewer(req: Request): Viewer | null {
  const role = req.get('x-demo-role')
  if (role === 'owner' || role === 'office') return { role, techId: null, name: role === 'owner' ? 'Owner' : 'Office' }
  if (role === 'dispatcher') return { role: 'dispatcher', techId: null, name: 'Naomi' }
  if (role !== 'technician') return null
  const techId = (req.get('x-demo-tech') ?? '').trim()
  if (!/^tech_[a-z0-9_]{1,40}$/.test(techId)) return { role: 'technician', techId: null, name: 'Technician' }
  return { role: 'technician', techId, name: 'Technician' }
}

function requireOfficeZelleConfirm(req: Request) {
  const viewer = currentViewer()
  if (viewer && !isOfficeRole(viewer.role)) throw new AccessError(403, 'Only the office can confirm a Zelle deposit.')
  if (!viewer && authPlan().mode === 'demo') {
    const role = req.get('x-demo-role')
    if (role !== 'owner' && role !== 'office') throw new AccessError(403, 'Only the office can confirm a Zelle deposit.')
  }
}

function isOpenApi(req: Request) {
  if (req.path.startsWith('/api/pay/')) return true
  if (req.path.startsWith('/api/change-orders/')) return true
  if (req.method === 'POST' && req.path === '/api/stripe/webhook') return true
  if (req.method === 'GET' && (req.path === '/api/health' || req.path === '/api/readiness' || req.path === '/api/auth' || req.path === '/api/auth/logout' || req.path === '/api/integrations')) return true
  if (req.method === 'POST' && (req.path === '/api/auth/session' || req.path === '/api/auth/login' || req.path === '/api/auth/logout')) return true
  if (req.method === 'GET' && (req.path === '/api/auth/google/start' || req.path === '/api/auth/google/callback')) return true
  if (req.method === 'POST' && req.path === '/api/highlevel/webhook') return true
  if (req.method === 'POST' && req.path === '/api/estimates/signed') return true
  if (req.method === 'POST' && req.path === '/api/tap/return') return true
  if (req.method === 'POST' && req.path === '/api/integrations/zelle-alert') return true
  if (req.method === 'POST' && req.path === '/api/client-errors') return true
  if (req.method === 'GET' && req.path.startsWith('/api/mb-sync/')) return true
  return false
}

export function createApp(dataFile: string, existing?: Store) {
  const store = existing ?? new Store(dataFile)
  const app = express()
  app.disable('x-powered-by')
  app.post('/api/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }), asyncRoute(async (req, res) => {
    const secrets = [process.env.STRIPE_WEBHOOK_SECRET, process.env.STRIPE_LIVE_WEBHOOK_SECRET]
      .map((value) => value?.trim() ?? '')
      .filter(Boolean)
    if (secrets.length === 0) {
      res.status(503).json({ error: 'Stripe webhook is not configured.' })
      return
    }
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : ''
    const header = req.get('stripe-signature') ?? ''
    if (!secrets.some((secret) => verifyStripeWebhook(raw, header, secret))) {
      res.status(400).json({ error: 'Webhook signature did not match.' })
      return
    }
    let event: unknown
    try {
      event = JSON.parse(raw)
    } catch {
      res.status(400).json({ error: 'Webhook body was not JSON.' })
      return
    }
    res.json(await store.recordStripeWebhook(event))
  }))
  app.use(express.json({ limit: '8mb' }))
  app.use((req, _res, next) => {
    const plan = authPlan()
    if (plan.mode === 'unconfigured' && req.path.startsWith('/api') && !isOpenApi(req)) {
      next(new AccessError(503, 'Sign-in not configured'))
      return
    }
    if (!req.path.startsWith('/api') || isOpenApi(req)) {
      runAs(null, () => next())
      return
    }
    if (plan.mode === 'demo') {
      runAs(demoViewer(req), () => next())
      return
    }
    const token = requestToken(req)
    if (plan.mode === 'local' || plan.mode === 'google') {
      if (plan.mode === 'google' && !plan.ready) {
        next(new AccessError(503, `Sign-in is not ready. Still needed: ${plan.missing.join(', ')}.`))
        return
      }
      store.viewerForToken(token).then((viewer) => {
        if (!viewer) {
          next(new AccessError(401, 'Sign in is required.'))
          return
        }
        runAs(viewer, () => next())
      }).catch(next)
      return
    }
    verifyAccessToken(token).then((viewer) => runAs(viewer, () => next())).catch(next)
  })

  app.use('/api', (req, _res, next) => {
    const viewer = currentViewer()
    const dispatcher = viewer?.role === 'dispatcher' || (!viewer && authPlan().mode === 'demo' && req.get('x-demo-role') === 'dispatcher')
    if (!dispatcher) {
      next()
      return
    }
    const pathName = req.originalUrl.split('?')[0] ?? ''
    if (dispatcherMayCall(req.method, pathName)) {
      next()
      return
    }
    next(new AccessError(403, 'The dispatcher cannot open money.'))
  })

  app.use('/api', (req, res, next) => {
    const send = res.json.bind(res)
    res.json = ((body: unknown) => {
      const viewer = currentViewer()
      const technician = viewer?.role === 'technician' || (!viewer && authPlan().mode === 'demo' && req.get('x-demo-role') === 'technician')
      const dispatcher = viewer?.role === 'dispatcher' || (!viewer && authPlan().mode === 'demo' && req.get('x-demo-role') === 'dispatcher')
      const pathName = req.originalUrl.split('?')[0] ?? ''
      const customerFacing = pathName.startsWith('/api/pay/') || pathName.startsWith('/api/change-orders/')
      const office = viewer?.role === 'office' || (!viewer && authPlan().mode === 'demo' && req.get('x-demo-role') === 'office')
      if (customerFacing || office) body = stripHomeKeys(body)
      if (technician && !customerFacing) return send(hidePartnerFromTech(body))
      if (dispatcher) return send(stripHomeAddress(hidePartnerFromTech(stripMoney(body))))
      return send(body)
    }) as typeof res.json
    next()
  })

  app.get('/zelle-qr.png', (_req, res) => {
    res.sendFile(path.join(root, 'public', 'zelle-qr.png'))
  })

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true })
  })

  app.get('/api/readiness', (_req, res) => {
    res.json(readiness())
  })

  app.get('/api/auth', (_req, res) => {
    const plan = authPlan()
    res.json({
      mode: plan.mode,
      accountsReady: plan.ready,
      storesPasswords: plan.storesPasswords,
      missing: plan.mode === 'demo' ? [] : plan.missing,
    })
  })

  app.post('/api/auth/session', asyncRoute(async (req, res) => {
    rejectPassword(req.body)
    const plan = authPlan()
    if (!plan.ready) {
      res.status(503).json({
        error: 'Sign-in is not turned on.',
        storesPasswords: false,
        mode: plan.mode,
        missing: plan.missing,
      })
      return
    }
    const token = typeof req.body?.token === 'string' ? req.body.token : ''
    res.json({ viewer: await verifyAccessToken(token), storesPasswords: false })
  }))

  app.post('/api/auth/logout', asyncRoute(async (req, res) => {
    store.revokeSession(requestToken(req))
    res.setHeader('set-cookie', clearedAuthCookies(req))
    res.json({ ok: true, redirect: logoutTarget() })
  }))

  app.get('/api/auth/logout', asyncRoute(async (req, res) => {
    store.revokeSession(requestToken(req))
    res.setHeader('set-cookie', clearedAuthCookies(req))
    res.redirect(logoutTarget())
  }))

  app.post('/api/auth/login', asyncRoute(async (req, res) => {
    const username = String(req.body?.username ?? '')
    const password = String(req.body?.password ?? '')
    const key = loginKey(req.ip || 'unknown', username)
    if (loginBlocked(key)) {
      res.status(429).json({ error: 'Too many sign-in tries. Wait 15 minutes and try again.' })
      return
    }
    try {
      const result = await store.login(username, password)
      clearLoginFailures(key)
      res.setHeader('set-cookie', sessionCookie(req, result.token))
      res.json(result)
    } catch (error) {
      if (error instanceof AccessError && error.status === 401) noteLoginFailure(key)
      throw error
    }
  }))

  app.post('/api/auth/accounts', asyncRoute(async (req, res) => {
    res.json(await store.createAccount(req.body ?? {}))
  }))

  app.get('/api/auth/accounts', asyncRoute(async (_req, res) => {
    res.json(await store.listAccounts())
  }))

  app.post('/api/auth/accounts/:id/disable', asyncRoute(async (req, res) => {
    res.json(await store.disableAccount(req.params.id))
  }))

  app.get('/api/audit', asyncRoute(async (_req, res) => {
    res.json(await store.auditLog())
  }))

  app.get('/api/tap-test', asyncRoute(async (_req, res) => {
    res.json(await store.tapTestState())
  }))

  app.post('/api/tap-test', asyncRoute(async (req, res) => {
    res.json(await store.recordTapTest(String(req.body?.optionId ?? ''), String(req.body?.actor ?? '')))
  }))

  app.get('/api/export/:kind', asyncRoute(async (req, res) => {
    const csv = await store.exportCsv(req.params.kind.replace(/\.csv$/, ''))
    res.setHeader('content-type', 'text/csv; charset=utf-8')
    res.setHeader('content-disposition', `attachment; filename="${req.params.kind.replace(/\.csv$/, '')}.csv"`)
    res.send(csv)
  }))

  app.get('/api/crm/dry-run', asyncRoute(async (_req, res) => {
    res.json(await store.crmPreview())
  }))

  app.get('/api/calendar/dry-run', asyncRoute(async (_req, res) => {
    res.json(await store.calendarPreview())
  }))

  app.get('/api/auth/google/start', asyncRoute(async (req, res) => {
    const state = randomBytes(16).toString('hex')
    res.setHeader('set-cookie', `eas_google_state=${state}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600${cookieSecure(req) ? '; Secure' : ''}`)
    const started = store.googleStart(`${appBaseUrl(req)}/api/auth/google/callback`, state)
    res.redirect(started.url)
  }))

  app.get('/api/auth/google/callback', asyncRoute(async (req, res) => {
    const code = String(req.query.code ?? '')
    const state = String(req.query.state ?? '')
    if (!state || state !== cookieValue(req, 'eas_google_state')) {
      throw new AccessError(401, 'Google sign-in state did not match.')
    }
    try {
      const result = await store.finishGoogle(code, `${appBaseUrl(req)}/api/auth/google/callback`)
      const next = result.needsName ? '/google-name' : signedInHome(result.viewer.role)
      res.setHeader('set-cookie', [
        sessionCookie(req, result.token),
        `eas_google_state=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${cookieSecure(req) ? '; Secure' : ''}`,
      ])
      res.redirect(`${next}#token=${encodeURIComponent(result.token)}&role=${encodeURIComponent(result.viewer.role)}&techId=${encodeURIComponent(result.viewer.techId)}&name=${encodeURIComponent(result.viewer.name)}`)
    } catch (error) {
      if (error instanceof AccessError && error.status === 403) {
        const email = error.email ? `?email=${encodeURIComponent(error.email)}` : ''
        res.redirect(`/account-not-setup${email}`)
        return
      }
      throw error
    }
  }))

  app.post('/api/auth/name', asyncRoute(async (req, res) => {
    res.json(await store.saveOwnName(String(req.body?.name ?? '')))
  }))

  app.get('/api/auth/google/allowlist', asyncRoute(async (_req, res) => {
    res.json(await store.listGoogleAllowlist())
  }))

  app.post('/api/auth/google/allowlist', asyncRoute(async (req, res) => {
    res.json(await store.saveGoogleAllow(req.body ?? {}))
  }))

  app.post('/api/auth/google/allowlist/remove', asyncRoute(async (req, res) => {
    res.json(await store.removeGoogleAllow(String(req.body?.email ?? '')))
  }))

  app.post('/api/auth/google/allowlist/email', asyncRoute(async (req, res) => {
    res.json(await store.changeGoogleAllowEmail(String(req.body?.from ?? ''), String(req.body?.to ?? '')))
  }))

  app.get('/api/auth/google/allowlist/matches', asyncRoute(async (req, res) => {
    res.json(await store.googleAllowMatches(String(req.query.email ?? ''), String(req.query.name ?? '')))
  }))

  app.post('/api/techs/:id/archive', asyncRoute(async (req, res) => {
    res.json(await store.archiveTech(String(req.params.id ?? '')))
  }))

  app.post('/api/techs/:id/delete', asyncRoute(async (req, res) => {
    res.json(await store.deleteTech(String(req.params.id ?? '')))
  }))

  app.post('/api/techs/merge', asyncRoute(async (req, res) => {
    res.json(await store.mergeTechs(String(req.body?.fromTechId ?? ''), String(req.body?.toTechId ?? '')))
  }))

  app.post('/api/problem-reports', asyncRoute(async (req, res) => {
    res.json(await store.saveProblemReport(req.body ?? {}))
  }))

  app.get('/api/problem-reports', asyncRoute(async (_req, res) => {
    res.json(await store.listProblemReports())
  }))

  app.post('/api/client-errors', asyncRoute(async (req, res) => {
    res.json(await store.recordClientError(req.body ?? {}))
  }))

  app.get('/api/error-log', asyncRoute(async (_req, res) => {
    res.json(await store.listErrorLog())
  }))

  app.get('/api/pay-admin', asyncRoute(async (_req, res) => {
    await store.ensureAllowedUsers()
    res.json(await store.payAdmin())
  }))

  app.patch('/api/pay-admin/:techId', asyncRoute(async (req, res) => {
    res.json(await store.savePayRule(req.params.techId, req.body ?? {}))
  }))

  app.post('/api/service-areas/move', asyncRoute(async (req, res) => {
    res.json(await store.moveZip(req.body ?? {}))
  }))

  app.post('/api/catalog/import', asyncRoute(async (req, res) => {
    res.json(await store.importPriceCsv(String(req.body?.csv ?? '')))
  }))

  app.post('/api/jobs/:id/lines', asyncRoute(async (req, res) => {
    res.json(await store.updateJobLines(req.params.id, req.body?.lines, req.get('x-demo-role')))
  }))

  app.post('/api/jobs/:id/items', asyncRoute(async (req, res) => {
    res.json(await store.saveJobItems(String(req.params.id), req.body?.lines, req.get('x-demo-role')))
  }))

  app.post('/api/jobs/:id/change-orders/:orderId/sign', asyncRoute(async (req, res) => {
    res.json(await store.signChangeOrder(String(req.params.id), String(req.params.orderId), req.body ?? {}))
  }))

  app.post('/api/jobs/:id/change-orders/:orderId/send-link', asyncRoute(async (req, res) => {
    res.json(await store.sendChangeOrderLink(String(req.params.id), String(req.params.orderId), appBaseUrl(req)))
  }))

  app.get('/api/change-orders/:token', asyncRoute(async (req, res) => {
    res.json(await store.changeOrderView(String(req.params.token)))
  }))

  app.post('/api/change-orders/:token/sign', asyncRoute(async (req, res) => {
    res.json(await store.signChangeOrderToken(String(req.params.token), req.body ?? {}))
  }))

  app.get('/api/highlevel/dry-run', asyncRoute(async (_req, res) => {
    res.json(await store.syncPreview())
  }))

  app.post('/api/highlevel/sync', asyncRoute(async (_req, res) => {
    res.json(await store.syncHighLevel())
  }))

  app.post('/api/highlevel/reconcile', asyncRoute(async (_req, res) => {
    res.json(await store.reconcileHighLevel())
  }))

  app.post('/api/highlevel/webhook', asyncRoute(async (req, res) => {
    const secret = req.get('x-highlevel-secret') || String(req.body?.secret ?? '')
    res.json(await store.receiveHighLevel(secret, req.body ?? {}))
  }))

  app.get('/api/integrations', (_req, res) => {
    res.json({ integrations: INTEGRATIONS })
  })

  app.get('/api/bootstrap', asyncRoute(async (req, res) => {
    const viewer = currentViewer()
    if (viewer && isOfficeRole(viewer.role)) void store.pullHighLevelForOffice().catch(() => undefined)
    res.json(await store.bootstrap(req.get('x-demo-role')))
  }))

  app.get('/api/owner/mb-sync', asyncRoute(async (_req, res) => {
    res.json(await store.mbSyncLog())
  }))

  app.get('/api/mb-sync/photo/:id', asyncRoute(async (req, res) => {
    const photo = await store.mbSyncPhoto(String(req.params.id), req.query.exp, req.query.sig)
    const match = photo ? /^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i.exec(photo.dataUrl) : null
    if (!match) {
      res.status(404).json({ error: 'Photo not found.' })
      return
    }
    res.setHeader('Content-Type', match[1].toLowerCase())
    res.setHeader('Cache-Control', 'private, no-store')
    res.send(Buffer.from(match[2], 'base64'))
  }))

  app.get('/api/mb-sync/invoice/:id', asyncRoute(async (req, res) => {
    const pdf = await store.mbSyncInvoicePdf(String(req.params.id), req.query.exp, req.query.sig)
    if (!pdf) {
      res.status(404).json({ error: 'Invoice not found.' })
      return
    }
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Cache-Control', 'private, no-store')
    res.send(pdf)
  }))

  app.get('/api/photos/:id', asyncRoute(async (req, res) => {
    const photo = await store.photoForViewer(String(req.params.id))
    const match = photo ? /^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i.exec(photo.dataUrl) : null
    if (!match) {
      res.status(404).json({ error: 'Photo not found.' })
      return
    }
    res.setHeader('Content-Type', match[1].toLowerCase())
    res.setHeader('Cache-Control', 'private, max-age=86400')
    res.send(Buffer.from(match[2], 'base64'))
  }))

  app.get('/api/route', asyncRoute(async (req, res) => {
    res.json(await lookupRoute(String(req.query.coords ?? '')))
  }))

  app.get('/api/geocode', asyncRoute(async (req, res) => {
    res.json(await lookupGeocode(String(req.query.q ?? '')))
  }))

  app.post('/api/customers/:id/geocode', asyncRoute(async (req, res) => {
    const point = await store.geocodeCustomer(String(req.params.id ?? ''))
    if (!point) throw new HttpError(404, 'Address was not found.')
    res.json(point)
  }))

  app.post('/api/demo/reset', asyncRoute(async (_req, res) => {
    res.json(await store.reset())
  }))

  app.patch('/api/settings', asyncRoute(async (req, res) => {
    res.json(await store.saveSettings(req.body ?? {}))
  }))

  app.post('/api/office/crm-history', asyncRoute(async (_req, res) => {
    res.json(await store.importHighLevelHistory())
  }))

  app.post('/api/office/crm-sync', asyncRoute(async (_req, res) => {
    res.json(await store.syncCrmNow())
  }))

  app.get('/api/office/customers', asyncRoute(async (req, res) => {
    res.json(await store.searchCustomers(String(req.query.q ?? ''), {
      offset: Number(req.query.offset ?? 0),
      limit: Number(req.query.limit ?? 50),
    }))
  }))

  app.get('/api/office/assign-hints', asyncRoute(async (req, res) => {
    res.json(await store.assignHints(String(req.query.jobId ?? '')))
  }))

  app.post('/api/dispatch/reorder', asyncRoute(async (req, res) => {
    res.json(await store.reorderRoute(req.body ?? {}))
  }))

  app.get('/api/dispatch/optimize', asyncRoute(async (req, res) => {
    res.json(await store.suggestRoute(String(req.query.techId ?? ''), String(req.query.date ?? '')))
  }))

  app.post('/api/dispatch/optimize/accept', asyncRoute(async (req, res) => {
    res.json(await store.acceptOptimizedRoute(req.body ?? {}))
  }))

  app.post('/api/customers', asyncRoute(async (req, res) => {
    res.json(await store.createCustomer(req.body ?? {}))
  }))

  app.patch('/api/customers/:id', asyncRoute(async (req, res) => {
    res.json(await store.updateCustomer(String(req.params.id), req.body ?? {}))
  }))

  app.post('/api/catalog', asyncRoute(async (req, res) => {
    res.json(await store.saveCatalog(req.body ?? {}))
  }))

  app.patch('/api/catalog/:id', asyncRoute(async (req, res) => {
    res.json(await store.saveCatalog({ ...req.body, id: req.params.id }))
  }))

  app.patch('/api/techs/:id', asyncRoute(async (req, res) => {
    res.json(await store.saveTech(req.params.id, req.body ?? {}))
  }))

  app.patch('/api/techs/:id/home', asyncRoute(async (req, res) => {
    res.json(await store.saveTechHome(req.params.id, req.body ?? {}))
  }))

  app.post('/api/jobs', asyncRoute(async (req, res) => {
    res.json(await store.createJob(req.body ?? {}))
  }))

  app.patch('/api/jobs/:id', asyncRoute(async (req, res) => {
    res.json(await store.updateJob(req.params.id, req.body ?? {}))
  }))

  app.delete('/api/jobs/:id', asyncRoute(async (req, res) => {
    res.json(await store.deleteJob(req.params.id))
  }))

  app.post('/api/jobs/:id/customer-status', asyncRoute(async (req, res) => {
    res.json(await store.setCustomerStatus(req.params.id, req.body ?? {}))
  }))

  app.post('/api/jobs/:id/status', asyncRoute(async (req, res) => {
    res.json(await store.setStatus(req.params.id, req.body?.status))
  }))

  app.post('/api/jobs/:id/on-my-way', asyncRoute(async (req, res) => {
    res.json(await store.markOnMyWay(req.params.id, { resend: req.body?.resend === true }))
  }))

  app.post('/api/jobs/:id/arrived', asyncRoute(async (req, res) => {
    res.json(await store.markArrived(req.params.id))
  }))

  app.post('/api/jobs/:id/checklist', asyncRoute(async (req, res) => {
    res.json(await store.setCheck(req.params.id, String(req.body?.lineId ?? ''), String(req.body?.itemId ?? ''), Boolean(req.body?.done)))
  }))

  app.post('/api/jobs/:id/photos', asyncRoute(async (req, res) => {
    res.json(await store.addPhoto(req.params.id, req.body ?? {}))
  }))

  app.get('/api/jobs/:id/document', asyncRoute(async (req, res) => {
    const kind = req.query.kind === 'estimate' ? 'estimate' : 'invoice'
    res.json(await store.previewDocument(req.params.id, kind, String(req.query.estimateId ?? '')))
  }))

  app.post('/api/jobs/:id/document/send', asyncRoute(async (req, res) => {
    res.json(await store.sendCustomerDocument(req.params.id, req.body ?? {}))
  }))

  app.post('/api/estimates/check-pending', asyncRoute(async (_req, res) => {
    res.json(await store.checkPendingSignatures())
  }))

  app.post('/api/jobs/:id/estimate-status', asyncRoute(async (req, res) => {
    res.json(await store.refreshEstimateSignature(String(req.params.id)))
  }))

  app.post('/api/estimates/signed', asyncRoute(async (req, res) => {
    const expected = process.env.EAS_ESTIMATES_WEBHOOK_TOKEN?.trim() ?? ''
    const header = req.get('authorization') ?? ''
    const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
    if (!expected || token !== expected) {
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    if (req.body?.event && req.body.event !== 'estimate.signed') {
      res.status(400).json({ error: 'That event is not an estimate signature.' })
      return
    }
    const signPage = String(req.body?.signPageUrl ?? '')
    const signToken = String(req.body?.token ?? '').trim() || (signPage.split('/e/')[1] ?? '').split(/[/?#]/)[0]?.trim() || ''
    const signatureRaw = String(req.body?.signaturePng ?? req.body?.signature_png ?? req.body?.signatureDataUrl ?? '')
    res.json(await store.applySignedEstimate({
      contactId: String(req.body?.contactId ?? ''),
      estimateNumber: String(req.body?.estimateNumber ?? ''),
      signerName: String(req.body?.signerName ?? ''),
      signedAt: String(req.body?.signedAt ?? ''),
      token: signToken,
      signerIp: String(req.body?.signerIp ?? req.body?.signer_ip ?? ''),
      signatureDataUrl: signatureRaw.startsWith('data:image/') ? signatureRaw : signatureRaw ? `data:image/png;base64,${signatureRaw}` : '',
    }))
  }))

  app.post('/api/jobs/:id/payments/tap', asyncRoute(async (req, res) => {
    res.json(await store.recordTap(req.params.id, req.body ?? {}))
  }))

  app.post('/api/jobs/:id/tap/start', asyncRoute(async (req, res) => {
    res.json(await store.startTapLaunch(req.params.id, req.body ?? {}, appBaseUrl(req)))
  }))

  app.post('/api/jobs/:id/tap/prepare', asyncRoute(async (req, res) => {
    res.json(await store.prepareStripeTap(req.params.id, req.body ?? {}))
  }))

  app.get('/api/jobs/:id/tap/status', asyncRoute(async (req, res) => {
    res.json(await store.tapPayStatus(req.params.id))
  }))

  app.post('/api/tap/return', asyncRoute(async (req, res) => {
    res.json(await store.finishTapReturn(req.body ?? {}))
  }))

  app.post('/api/jobs/:id/payments/tap-office', asyncRoute(async (req, res) => {
    res.json(await store.markTapPaid(req.params.id, req.body ?? {}))
  }))

  // Chase Zelle alert forwarded by the Gmail routine. Authenticated by the shared secret header.
  app.post('/api/integrations/zelle-alert', asyncRoute(async (req, res) => {
    const expected = process.env.ZELLE_ALERT_SECRET?.trim() ?? ''
    if (!expected) {
      res.status(503).json({ error: 'Zelle alerts are not configured.' })
      return
    }
    const given = String(req.get('x-zelle-alert-secret') ?? '').trim()
    const a = createHash('sha256').update(given).digest()
    const b = createHash('sha256').update(expected).digest()
    if (!given || !timingSafeEqual(a, b)) {
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    const { result, confirmed } = await store.processZelleAlert(req.body ?? {})
    if (confirmed) store.sendZelleReceiptAfterConfirm(confirmed.jobId, confirmed.amount)
    res.json(result)
  }))

  app.get('/api/unmatched-zelle', asyncRoute(async (_req, res) => {
    res.json(await store.listUnmatchedZelle())
  }))

  app.post('/api/unmatched-zelle/:id/apply', asyncRoute(async (req, res) => {
    requireOfficeZelleConfirm(req)
    res.json(await store.applyUnmatchedZelle(req.params.id, String(req.body?.jobId ?? '')))
  }))

  app.post('/api/unmatched-zelle/:id/dismiss', asyncRoute(async (req, res) => {
    requireOfficeZelleConfirm(req)
    res.json(await store.dismissUnmatchedZelle(req.params.id))
  }))

  app.get('/api/unmatched', asyncRoute(async (_req, res) => {
    res.json(await store.listUnmatched())
  }))

  app.post('/api/unmatched/:id/attach', asyncRoute(async (req, res) => {
    res.json(await store.attachUnmatched(req.params.id, String(req.body?.jobId ?? '')))
  }))

  app.post('/api/jobs/:id/payments/zelle', asyncRoute(async (req, res) => {
    res.json(await store.recordZelle(req.params.id, req.body ?? {}))
  }))

  app.post('/api/jobs/:id/payments/cash', asyncRoute(async (req, res) => {
    res.json(await store.recordCash(req.params.id, req.body ?? {}))
  }))

  app.post('/api/cash-handoffs', asyncRoute(async (req, res) => {
    res.json(await store.recordCashHandoff(req.body ?? {}))
  }))

  app.post('/api/jobs/:id/payments/zelle-received', asyncRoute(async (req, res) => {
    requireOfficeZelleConfirm(req)
    res.json(await store.receiveZelle(req.params.id, req.body ?? {}))
  }))

  app.post('/api/jobs/:id/pay-link/send', asyncRoute(async (req, res) => {
    res.json(await store.sendPayLink(req.params.id, publicOrigin(req)))
  }))

  app.post('/api/jobs/:id/zelle/send', asyncRoute(async (req, res) => {
    res.json(await store.sendZelle(req.params.id, publicOrigin(req)))
  }))

  app.post('/api/payments/:id/refund', asyncRoute(async (req, res) => {
    res.json(await store.refundPayment(req.params.id, req.body?.amount))
  }))

  app.post('/api/payments/:id/resolve', asyncRoute(async (req, res) => {
    const action = req.body?.action === 'clear' ? 'clear' : 'confirm'
    if (action === 'confirm') requireOfficeZelleConfirm(req)
    res.json(await store.resolvePayment(req.params.id, action))
  }))

  app.post('/api/jobs/:id/sign', asyncRoute(async (req, res) => {
    res.json(await store.signJob(String(req.params.id), req.body ?? {}))
  }))

  app.post('/api/jobs/:id/links', asyncRoute(async (req, res) => {
    res.json(await store.ensureLink(req.params.id))
  }))

  app.post('/api/links/:token/sent', asyncRoute(async (req, res) => {
    res.json(await store.markLinkSent(req.params.token, req.body?.via))
  }))

  app.get('/api/pay/:token', asyncRoute(async (req, res) => {
    res.json(await store.payView(req.params.token))
  }))

  app.post('/api/pay/:token/sign', asyncRoute(async (req, res) => {
    res.json(await store.signPay(req.params.token, req.body ?? {}))
  }))

  app.get('/api/pay/:token/invoice', asyncRoute(async (req, res) => {
    res.json(await store.invoiceForToken(req.params.token))
  }))

  app.get('/api/invoices/:id', asyncRoute(async (req, res) => {
    res.json(await store.invoiceById(req.params.id))
  }))

  app.post('/api/invoices/:id/mister-brush-paid-invoice', asyncRoute(async (req, res) => {
    res.json(await store.resendMisterBrushPaidInvoice(String(req.params.id)))
  }))

  app.post('/api/pay/:token/checkout', asyncRoute(async (req, res) => {
    res.json(await store.startCheckout(req.params.token, req.body ?? {}, publicOrigin(req)))
  }))

  app.post('/api/pay/:token/checkout/complete', asyncRoute(async (req, res) => {
    res.json(await store.completeCheckout(req.params.token, String(req.body?.sessionId ?? '')))
  }))

  app.post('/api/pay/:token/intent/quote', asyncRoute(async (req, res) => {
    res.json(await store.quoteStripeIntent(req.params.token, String(req.body?.confirmationTokenId ?? ''), req.body?.tip))
  }))

  app.post('/api/pay/:token/intent/confirm', asyncRoute(async (req, res) => {
    res.json(await store.confirmStripeIntent(req.params.token, req.body ?? {}, publicOrigin(req)))
  }))

  app.post('/api/pay/:token/intent/finish', asyncRoute(async (req, res) => {
    res.json(await store.finishStripeIntent(req.params.token, String(req.body?.paymentIntentId ?? '')))
  }))

  app.post('/api/pay/:token', asyncRoute(async (req, res) => {
    res.json(await store.payToken(req.params.token, req.body ?? {}))
  }))

  app.post('/api/messages', asyncRoute(async (req, res) => {
    res.json(await store.addMessage(req.body ?? {}))
  }))

  app.post('/api/reviews', asyncRoute(async (req, res) => {
    res.json(await store.sendReview(String(req.body?.jobId ?? ''), req.get('x-demo-role')))
  }))

  app.post('/api/estimates', asyncRoute(async (req, res) => {
    res.json(await store.saveEstimate(req.body ?? {}))
  }))

  app.patch('/api/estimates/:id', asyncRoute(async (req, res) => {
    res.json(await store.saveEstimate({ ...req.body, id: req.params.id }))
  }))

  app.post('/api/estimates/:id/sign', asyncRoute(async (req, res) => {
    res.json(await store.signEstimate(req.params.id, req.body ?? {}))
  }))

  app.post('/api/estimates/:id/convert', asyncRoute(async (req, res) => {
    res.json(await store.convertEstimate(req.params.id))
  }))

  app.post('/api/payouts', asyncRoute(async (req, res) => {
    res.json(await store.addPayout(req.body ?? {}))
  }))

  app.post('/api/payout-weeks', asyncRoute(async (req, res) => {
    res.json(await store.setPayoutWeek(req.body ?? {}))
  }))

  app.get('/api/payouts.csv', asyncRoute(async (req, res) => {
    const csv = await store.payoutCsv(String(req.query.start ?? ''), String(req.query.techId ?? ''), req.get('x-demo-role'))
    res.setHeader('content-type', 'text/csv; charset=utf-8')
    res.setHeader('content-disposition', 'attachment; filename="payout.csv"')
    res.send(csv)
  }))

  app.post('/api/settlements', asyncRoute(async (req, res) => {
    res.json(await store.markSettlement(String(req.body?.start ?? ''), String(req.body?.end ?? '')))
  }))

  registerLocationRoutes(app, liveLocationsFor(store))

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' })
  })

  const dist = path.join(root, 'dist')
  const indexHtml = path.join(dist, 'index.html')
  if (existsSync(indexHtml)) {
    app.use(express.static(dist))
    app.use(async (req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) return next()
      if (/\.[a-z0-9]+$/i.test(req.path)) return next()
      try {
        const plan = authPlan()
        let dispatcher = false
        if (plan.mode === 'demo') dispatcher = req.get('x-demo-role') === 'dispatcher'
        else if (plan.mode === 'google' || plan.mode === 'local') {
          const viewer = await store.viewerForToken(requestToken(req))
          dispatcher = viewer?.role === 'dispatcher'
        }
        if (dispatcher && !dispatcherMayOpenPage(req.path)) {
          res.status(403).type('html').send('<!doctype html><html><head><meta charset="utf-8"><title>Not available</title></head><body><h1>Not available</h1><p>The dispatcher can open Jobs, Dispatch, Customers and New job.</p><p><a href="/office/dispatch">Go to Dispatch</a></p></body></html>')
          return
        }
      } catch {
        // Fall through to the app, which handles sign-in itself.
      }
      next()
    })
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) return next()
      if (authPlan().mode === 'unconfigured' && !req.path.startsWith('/pay/') && req.path !== '/tap/return') {
        res.status(503).type('html').send('<!doctype html><html><head><meta charset="utf-8"><title>Sign-in not configured</title></head><body><h1>Sign-in not configured</h1><p>This app is not open. Google sign-in has to be set before real jobs can be shown.</p></body></html>')
        return
      }
      res.sendFile(indexHtml)
    })
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const viewer = currentViewer()
    const hidePartner = viewer?.role === 'technician' || viewer?.role === 'dispatcher' || (!viewer && authPlan().mode === 'demo' && (_req.get('x-demo-role') === 'technician' || _req.get('x-demo-role') === 'dispatcher'))
    if (error instanceof HttpError || error instanceof AccessError) {
      const body: Record<string, unknown> = { error: hidePartner ? scrubPartnerText(error.message) : error.message }
      if (error instanceof HttpError && error.extra) Object.assign(body, error.extra)
      res.status(error.status).json(body)
      return
    }
    const message = error instanceof Error ? error.message : 'Something went wrong.'
    void store.recordServerError(error, _req.path).catch(() => undefined)
    res.status(500).json({ error: hidePartner ? scrubPartnerText(message) : message })
  })

  return { app, store }
}
