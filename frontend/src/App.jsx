import { Routes, Route } from 'react-router-dom'
import Sidebar from './components/Sidebar.jsx'
import Dashboard from './pages/Dashboard.jsx'
import Automations from './pages/Automations.jsx'
import Comments from './pages/Comments.jsx'
import Messages from './pages/Messages.jsx'
import WhatsAppHub from './pages/WhatsAppHub.jsx'
import Catalog from './pages/Catalog.jsx'
import CrmCustomers from './pages/CrmCustomers.jsx'
import Orders from './pages/Orders.jsx'
import DeliveryZones from './pages/DeliveryZones.jsx'
import Settings from './pages/Settings.jsx'
import Admin from './pages/Admin.jsx'
import AuthPage from './pages/AuthPage.jsx'
import PrivacyPolicy from './pages/PrivacyPolicy.jsx'
import DataDeletion from './pages/DataDeletion.jsx'
import { useAuth } from './context/AuthContext.jsx'
import { useState, useEffect } from 'react'
import { Loader2, Menu } from 'lucide-react'

export default function App() {
  const { user, loading } = useAuth()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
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
      <Sidebar
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Mobile Top Bar */}
        <header className="md:hidden flex items-center justify-between px-4 py-3 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 flex-shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
            aria-label="Abrir menú"
          >
            <Menu size={20} />
          </button>
          <span className="font-bold text-base text-gray-900 dark:text-white">
            🤖 MetaBot <span className="text-purple-500">AI</span>
          </span>
          <div className="w-10" />
        </header>
        <main className="flex-1 overflow-y-auto overflow-x-hidden">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/automations" element={<Automations />} />
          <Route path="/comments" element={<Comments />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/whatsapp" element={<WhatsAppHub />} />
          <Route path="/catalog" element={<Catalog />} />
          <Route path="/crm" element={<CrmCustomers />} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/delivery-zones" element={<DeliveryZones />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/admin" element={<Admin />} />
        </Routes>
        </main>
      </div>
    </div>
  )
}
