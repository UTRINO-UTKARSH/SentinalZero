
import { lazy, Suspense } from 'react'
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
} from 'react-router-dom'

import {
  SignIn,
  SignUp,
  useAuth,
} from '@clerk/react'
import AuthLayout, { clerkAppearance } from './components/AuthLayout'
import AuthBridge from './components/AuthBridge'

// Existing pages
const Home = lazy(() => import('./Pages/Home'))
const Dashboard = lazy(() => import('./Pages/Dashboard'))
const News = lazy(() => import('./Pages/dashboard/News'))
const PackageTest = lazy(() => import('./Pages/dashboard/PackageTest'))
const Reports = lazy(() => import('./Pages/dashboard/Reports'))
const Docs = lazy(() => import('./Pages/Docs'))
const LinkPage = lazy(() => import('./Pages/Link'))

// Dashboard authentication protection
function ProtectedRoute({ children }) {
  const { isLoaded, isSignedIn } = useAuth()

  if (!isLoaded) {
    return <div className="min-h-screen bg-[#08080c]" />
  }

  if (!isSignedIn) {
    return <Navigate to="/sign-in" replace />
  }

  return children
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthBridge />
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#08080c]" />
        }
      >
        <Routes>
          {/* Public pages */}
          <Route path="/" element={<Home />} />
          <Route path="/docs" element={<Docs />} />
          {/* approve a terminal login (sentinalzero login) */}
          <Route path="/link" element={<LinkPage />} />

          {/* Sign in */}
          <Route
            path="/sign-in/*"
            element={
              <AuthLayout mode="sign-in">
                <SignIn
                  routing="hash"
                  appearance={clerkAppearance}
                />
              </AuthLayout>
            }
          />

          {/* Sign up */}
          <Route
            path="/sign-up/*"
            element={
              <AuthLayout mode="sign-up">
                <SignUp
                  routing="hash"
                  appearance={clerkAppearance}
                />
              </AuthLayout>
            }
          />

          {/* Protected dashboard */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <Dashboard />
              </ProtectedRoute>
            }
          >
            <Route
              index
              element={<Navigate to="news" replace />}
            />

            <Route path="news" element={<News />} />
            <Route path="packages" element={<PackageTest />} />
            <Route path="reports" element={<Reports />} />
          </Route>

          {/* Fallback */}
          <Route
            path="*"
            element={<Navigate to="/" replace />}
          />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
