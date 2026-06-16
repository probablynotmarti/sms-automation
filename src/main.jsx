import { StrictMode, Component } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import LoginPage from './pages/LoginPage'
import CRODashboard from '../CRODashboard.jsx'
import BookingPage from './pages/BookingPage.jsx'

class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }
  static getDerivedStateFromError(error) {
    return { error }
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ fontFamily: 'monospace', padding: 32, background: '#fff1f2', minHeight: '100vh' }}>
          <h2 style={{ color: '#be123c', marginBottom: 8 }}>Something went wrong</h2>
          <pre style={{ whiteSpace: 'pre-wrap', color: '#9f1239', fontSize: 13 }}>
            {this.state.error?.message}
            {'\n\n'}
            {this.state.error?.stack}
          </pre>
        </div>
      )
    }
    return this.props.children
  }
}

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

const isBookingRoute = window.location.pathname.startsWith('/book')

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      {isBookingRoute ? (
        <BookingPage />
      ) : (
        <AuthProvider>
          <App />
        </AuthProvider>
      )}
    </ErrorBoundary>
  </StrictMode>,
)
