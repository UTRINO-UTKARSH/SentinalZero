import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'

// Lazy-loaded so the dashboard doesn't download three.js, and vice versa.
const Home = lazy(() => import('./Pages/Home'))
const Dashboard = lazy(() => import('./Pages/Dashboard'))
const News = lazy(() => import('./Pages/dashboard/News'))
const PackageTest = lazy(() => import('./Pages/dashboard/PackageTest'))
const Reports = lazy(() => import('./Pages/dashboard/Reports'))
const Docs = lazy(() => import('./Pages/Docs'))

export default function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<div className="min-h-screen bg-black" />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="/dashboard" element={<Dashboard />}>
            <Route index element={<Navigate to="news" replace />} />
            <Route path="news" element={<News />} />
            <Route path="packages" element={<PackageTest />} />
            <Route path="reports" element={<Reports />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
