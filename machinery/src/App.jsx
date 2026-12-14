import { Suspense, useEffect } from 'react'
import { Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { PageErrorBoundary, lazyPage } from './lib/lazyPage.jsx'
import { useAuth } from './auth/AuthContext.jsx'
import { INTRANET_URL, MANTAP_HOME } from './lib/supabase.js'
import { Card, Spinner } from './components/ui.jsx'

// Mantap › Machinery: the Worker CMMS phone screens (moved here from CMMS 2,
// repo MJM-Machinery-Portal). Data and sign-in are still CMMS 2's: the person
// is signed in there through MJM Intranet; both sites share one address, so
// that sign-in is seen here too.
const FuelRecordMobile = lazyPage(() => import('./pages/diesel/FuelRecordMobile.jsx'))
const RepairMobile = lazyPage(() => import('./pages/machinery/RepairMobile.jsx'))
const RequestStatus = lazyPage(() => import('./pages/machinery/RequestStatus.jsx'))
const WorkerFuel = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerFuel })))
const WorkerHome = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerHome })))
const WorkerService = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerService })))
const WorkerServiceHistory = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerServiceHistory })))
const WorkerBreakdown = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerBreakdown })))
const WorkerShell = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerShell })))

export default function App() {
  const { ready } = useAuth()
  if (!ready) return <FullSpinner />
  return (
    <PageErrorBoundary>
      <Suspense fallback={<FullSpinner />}>
        <Routes>
          <Route element={<RequireMachineryUser />}>
            <Route path="/app" element={<WorkerShell />}>
              <Route index element={<WorkerHome />} />
              <Route path="fuel" element={<WorkerFuel />}>
                <Route index element={<FuelRecordMobile />} />
              </Route>
              <Route path="service" element={<WorkerService />} />
              <Route path="service/history" element={<WorkerServiceHistory />} />
              <Route path="breakdown" element={<WorkerBreakdown />} />
              <Route path="repair/:kind" element={<RepairMobile />} />
              <Route path="request/:id" element={<RequestStatus />} />
              <Route path="*" element={<Navigate to="/app" replace />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
      </Suspense>
    </PageErrorBoundary>
  )
}

// Signed in to CMMS 2 AND a CMMS 2 user (machinery_portal_admins); the
// database enforces the same rule.
function RequireMachineryUser() {
  const { user, access, handoff, handoffError, logout } = useAuth()
  if (!user) {
    if (handoff === 'pending') return <FullSpinner label="Signing in from MJM Intranet…" />
    if (handoff === 'failed') return <GoToIntranet title="Could not sign in" body={handoffError} />
    return <RedirectToIntranet />
  }
  if (access === 'unknown') return <FullSpinner />
  if (access !== 'granted') {
    return (
      <Box
        title="No Machinery access"
        body={access === 'error' ? 'Could not check access. Please try again.' : `${user.email} is not a Machinery (CMMS 2) user. Ask the office to add you.`}
      >
        <button onClick={logout} className="mt-4 inline-flex h-11 items-center rounded-xl border border-slate-300 px-5 text-sm font-semibold text-slate-700">
          Back to Mantap
        </button>
      </Box>
    )
  }
  return <Outlet />
}

// No sign-in yet: Machinery is signed in through MJM Intranet (the same login as CMMS 2).
function RedirectToIntranet() {
  useEffect(() => {
    const t = setTimeout(() => window.location.replace(INTRANET_URL), 1500)
    return () => clearTimeout(t)
  }, [])
  return <GoToIntranet title="Please log in at MJM Intranet" body="Machinery uses your MJM Intranet login. Taking you there… then open Machinery again." />
}

function GoToIntranet({ title, body }) {
  return (
    <Box title={title} body={body}>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <a href={INTRANET_URL} className="inline-flex h-11 items-center rounded-xl bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-dark">
          Go to MJM Intranet
        </a>
        <a href={MANTAP_HOME} className="inline-flex h-11 items-center rounded-xl border border-slate-300 px-5 text-sm font-semibold text-slate-700">
          Back to Mantap
        </a>
      </div>
    </Box>
  )
}

function Box({ title, body, children }) {
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-app items-center px-5">
      <Card className="w-full p-6 text-center">
        <p className="text-base font-semibold text-slate-800">{title}</p>
        <p className="mt-1 text-sm text-slate-500">{body}</p>
        {children}
      </Card>
    </div>
  )
}

function FullSpinner({ label }) {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 text-brand">
      <Spinner className="h-8 w-8" />
      {label && <p className="text-sm text-slate-500">{label}</p>}
    </div>
  )
}
