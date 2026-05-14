import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import LoginPage from './pages/LoginPage'
import CRODashboard from '../CRODashboard.jsx'

function App() {
  const { user, loading } = useAuth()

  if (loading) {
    return (
      <div
        className="flex h-screen items-center justify-center bg-slate-50"
        style={{ fontFamily: "'Inter','Helvetica Neue',Arial,sans-serif" }}
      >
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-[3px] border-blue-600 border-t-transparent rounded-full animate-spin" />
          <p className="text-sm font-medium text-slate-500">Loading…</p>
        </div>
      </div>
    )
  }

  return user ? <CRODashboard /> : <LoginPage />
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
)
