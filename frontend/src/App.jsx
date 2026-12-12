import { Routes, Route } from 'react-router-dom'
import Sidebar from './components/Sidebar.jsx'
import Dashboard from './pages/Dashboard.jsx'
import Automations from './pages/Automations.jsx'
import Comments from './pages/Comments.jsx'
import Messages from './pages/Messages.jsx'
import Catalog from './pages/Catalog.jsx'
import Settings from './pages/Settings.jsx'
import AuthPage from './pages/AuthPage.jsx'
import PrivacyPolicy from './pages/PrivacyPolicy.jsx'
import DataDeletion from './pages/DataDeletion.jsx'
import { useAuth } from './context/AuthContext.jsx'
import { useState, useEffect } from 'react'
import { Loader2 } from 'lucide-react'

export default function App() {
  const { user, loading } = useAuth()
  const [dark, setDark] = useState(() => {
    return localStorage.getItem('theme') === 'dark'
  })

  useEffect(() => {
    if (dark) {
      document.documentElement.classList.add('dark')
      localStorage.setItem('theme', 'dark')
    } else {
      document.documentElement.classList.remove('dark')
      localStorage.setItem('theme', 'light')
    }
  }, [dark])

  const pathname = window.location.pathname
  if (pathname === '/privacy') {
    return <PrivacyPolicy />
  }
  if (pathname === '/data-deletion') {
    return <DataDeletion />
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950">
        <Loader2 className="animate-spin text-purple-500" size={32} />
      </div>
    )
  }

  if (!user) {
    return <AuthPage />
  }

  return (
    <div className="flex h-screen overflow-hidden bg-gray-50 dark:bg-gray-950">
      <Sidebar dark={dark} onToggleDark={() => setDark((d) => !d)} />
      <main className="flex-1 overflow-y-auto">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/automations" element={<Automations />} />
          <Route path="/comments" element={<Comments />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/catalog" element={<Catalog />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </main>
    </div>
  )
}
