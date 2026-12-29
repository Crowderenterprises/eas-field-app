import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { useDataState } from './data.tsx'
import { CustomerPage, EstimatePage, MoneyPage, MorePage, PriceList, RoutePage, Welcome } from './extras.tsx'
import { CashFlow, LinkFlow, PayHub, PayPage, TapFlow, TapReturnPage, TapStripeFlow, ZelleFlow, ZelleQrPage } from './flows.tsx'
import { ChatPage, JobDetail, JobsHome, NotesPage, PhotosPage, ReviewPage, SendDocumentPage, SignJobPage } from './job.tsx'
import { AuditPage, CalendarDryRunPage, CrmDryRunPage, ExportPage, GoLivePage, UsersPage } from './goLive.tsx'
import { AdminPage } from './admin.tsx'
import { AccountNotSetupPage, GoogleNamePage, GoogleSignInPage } from './googleSignIn.tsx'
import { ChangeOrderSignPage, JobItemsPage, PublicChangeOrderPage } from './changeOrder.tsx'
import { StaffInvoicePage } from './invoice.tsx'
import { rememberTapTestReturn, TapTestPage } from './tapTest.tsx'
import { CatalogScreen, Dashboard, Dispatch, DispatcherJobs, JobForm, OfficeMoney, SettingsPage, SettlementPage, TeamPage, TechBalance, UnmatchedPage } from './office.tsx'
import { FollowUpsPage } from './customerStatus.tsx'
import { ErrorLogPage, ProblemReportsPage, ReportProblemPage } from './support.tsx'
import { CustomersPage } from './customers.tsx'
import { useSession } from './session.tsx'
import { LocationTracker } from './locationTracker.tsx'
import { signedInHome, signedOutPath, sessionUsable } from '../shared/signIn.ts'
import { LoadError, Loading, OfficeChrome, PageState, TechChrome } from './ui.tsx'

function Home() {
  const { ready, session, authMode } = useSession()
  if (!ready) return <Loading />
  if (!sessionUsable(session, authMode)) return <Navigate to={signedOutPath(authMode)} replace />
  return <Navigate to={signedInHome(session!.role)} replace />
}

function RequireSession() {
  const { ready, session, authMode } = useSession()
  if (!ready) return <Loading />
  if (!sessionUsable(session, authMode)) return <Navigate to={signedOutPath(authMode)} replace />
  return <Outlet />
}

function TapTestGate() {
  const { ready, session, authMode } = useSession()
  if (!ready) return <Loading />
  if (!sessionUsable(session, authMode)) {
    rememberTapTestReturn()
    return <Navigate to={signedOutPath(authMode)} replace />
  }
  return <TapTestPage />
}

function DataGate() {
  const { data, loading, error, reload } = useDataState()
  if (loading && !data) return <Loading />
  if (!data) return <LoadError message={error?.includes('Sign-in not configured') ? 'Sign-in not configured' : (error ?? 'Could not load the app.')} onRetry={() => void reload()} />
  return <Outlet />
}

function TechLayout() {
  const { session } = useSession()
  if (session?.role === 'dispatcher') return <Navigate to="/office/dispatch" replace />
  return (
    <PageState>
      <TechChrome>
        <LocationTracker />
        <Outlet />
      </TechChrome>
    </PageState>
  )
}

function OfficeLayout() {
  const { session } = useSession()
  const location = useLocation()
  if (session?.role === 'technician') return <Navigate to="/week" replace />
  if (session?.role === 'dispatcher') {
    const path = location.pathname
    const allowed = path === '/office/jobs' || path === '/office/dispatch' || path === '/office/route' || path === '/office/customers' || path.startsWith('/office/jobs/') || path === '/office/follow-ups'
    if (!allowed) return <Navigate to="/office/dispatch" replace />
  }
  return (
    <PageState>
      <OfficeChrome>
        <Outlet />
      </OfficeChrome>
    </PageState>
  )
}

export function App() {
  return (
    <Routes>
      <Route path="/pay/:token" element={<PayPage />} />
      <Route path="/pay/:token/invoice" element={<PayPage />} />
      <Route path="/change-order/:token" element={<PublicChangeOrderPage />} />
      <Route path="/tap/return" element={<TapReturnPage />} />
      <Route path="/welcome" element={<Welcome />} />
      <Route path="/tap-test" element={<TapTestGate />} />
      <Route path="/google-sign-in" element={<GoogleSignInPage />} />
      <Route path="/google-name" element={<GoogleNamePage />} />
      <Route path="/account-not-setup" element={<AccountNotSetupPage />} />
      <Route path="/" element={<Home />} />
      <Route element={<RequireSession />}>
        <Route element={<DataGate />}>
          <Route element={<TechLayout />}>
            <Route path="/week" element={<JobsHome mode="week" />} />
            <Route path="/today" element={<JobsHome mode="today" />} />
            <Route path="/upcoming" element={<JobsHome mode="upcoming" />} />
            <Route path="/past" element={<JobsHome mode="past" />} />
            <Route path="/jobs/:id" element={<JobDetail />} />
            <Route path="/jobs/:id/pay" element={<PayHub />} />
            <Route path="/jobs/:id/sign" element={<SignJobPage />} />
            <Route path="/jobs/:id/items" element={<JobItemsPage />} />
            <Route path="/jobs/:id/change-order" element={<ChangeOrderSignPage />} />
            <Route path="/invoices/:id" element={<StaffInvoicePage />} />
            <Route path="/jobs/:id/tap" element={<TapFlow />} />
            <Route path="/jobs/:id/tap-stripe" element={<TapStripeFlow />} />
            <Route path="/jobs/:id/link" element={<LinkFlow />} />
            <Route path="/jobs/:id/zelle" element={<ZelleFlow />} />
            <Route path="/jobs/:id/cash" element={<CashFlow />} />
            <Route path="/jobs/:id/zelle-qr" element={<ZelleQrPage />} />
            <Route path="/jobs/:id/photos" element={<PhotosPage />} />
            <Route path="/jobs/:id/send" element={<SendDocumentPage />} />
            <Route path="/jobs/:id/notes" element={<NotesPage />} />
            <Route path="/jobs/:id/chat" element={<ChatPage />} />
            <Route path="/jobs/:id/review" element={<ReviewPage />} />
            <Route path="/jobs/:id/estimate" element={<EstimatePage />} />
            <Route path="/estimates/new" element={<EstimatePage />} />
            <Route path="/estimates/:id" element={<EstimatePage />} />
            <Route path="/customers/:id" element={<CustomerPage />} />
            <Route path="/route" element={<RoutePage />} />
            <Route path="/money" element={<MoneyPage />} />
            <Route path="/more" element={<MorePage />} />
            <Route path="/report-problem" element={<ReportProblemPage />} />
            <Route path="/prices" element={<div className="pad"><PriceList editing={false} /></div>} />
          </Route>
          <Route element={<OfficeLayout />}>
            <Route path="/office" element={<Dashboard />} />
            <Route path="/office/jobs" element={<DispatcherJobs />} />
            <Route path="/office/follow-ups" element={<FollowUpsPage />} />
            <Route path="/office/dispatch" element={<Dispatch />} />
            <Route path="/office/customers" element={<CustomersPage />} />
            <Route path="/office/route" element={<RoutePage />} />
            <Route path="/office/jobs/new" element={<JobForm />} />
            <Route path="/office/jobs/:id" element={<JobForm />} />
            <Route path="/office/team" element={<TeamPage />} />
            <Route path="/office/money" element={<OfficeMoney />} />
            <Route path="/office/unmatched" element={<UnmatchedPage />} />
            <Route path="/office/invoices/:id" element={<StaffInvoicePage />} />
            <Route path="/office/settlement" element={<SettlementPage />} />
            <Route path="/office/catalog" element={<CatalogScreen />} />
            <Route path="/office/settings" element={<SettingsPage />} />
            <Route path="/office/go-live" element={<GoLivePage office />} />
            <Route path="/office/crm" element={<CrmDryRunPage />} />
            <Route path="/office/calendar" element={<CalendarDryRunPage />} />
            <Route path="/office/users" element={<UsersPage />} />
            <Route path="/office/audit" element={<AuditPage />} />
            <Route path="/office/report-problem" element={<ReportProblemPage office />} />
            <Route path="/office/problems" element={<ProblemReportsPage />} />
            <Route path="/office/errors" element={<ErrorLogPage />} />
            <Route path="/office/export" element={<ExportPage />} />
            <Route path="/office/admin" element={<AdminPage />} />
            <Route path="/office/techs/:id" element={<TechBalance />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
