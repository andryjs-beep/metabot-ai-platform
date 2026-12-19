import { useState, useRef, useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Search,
  Send,
  Bot,
  ShoppingBag,
  X,
  Loader2,
  MessageCircle,
  PauseCircle,
  PlayCircle,
  Bell,
  AlertCircle,
} from 'lucide-react'
import { api } from '../api/client.js'
import MediaComposerControls from '../components/MediaComposerControls.jsx'
import PlatformBadge from '../components/PlatformBadge.jsx'
import Modal from '../components/Modal.jsx'

const CRM_STAGES = [
  { id: 'new', label: 'Nuevo', cls: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300' },
  { id: 'interested', label: 'Interesado', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' },
  { id: 'paid', label: 'Pagado', cls: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300' },
  { id: 'closed', label: 'Cerrado', cls: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400' },
]

const playNotificationChime = () => {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(660, ctx.currentTime)
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12)
    gain.gain.setValueAtTime(0.08, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.25)
  } catch {
    // ignore autoplay restriction
  }
}

const DEMO_CONVERSATIONS = [
  {
    id: '1',
    platform: 'instagram',
    userName: 'Maria Garcia',
    lastMessage: '¿Tienen disponible en talla M?',
    lastTime: '2m ago',
    unread: 2,
    messages: [
      { id: 'm1', from: 'user', text: 'Hola! vi su publicación', time: '10:30' },
      { id: 'm2', from: 'bot', text: '¡Hola! ¿En qué puedo ayudarte? 😊', time: '10:30' },
      { id: 'm3', from: 'user', text: '¿Tienen disponible en talla M?', time: '10:32' },
    ],
  },
  {
    id: '2',
    platform: 'facebook',
    userName: 'Carlos Ruiz',
    lastMessage: '¿Cuánto tarda el envío?',
    lastTime: '15m ago',
    unread: 0,
    messages: [
      { id: 'm1', from: 'user', text: 'Buenos días', time: '09:00' },
      { id: 'm2', from: 'bot', text: '¡Buenos días! ¿Cómo puedo ayudarte hoy?', time: '09:00' },
      { id: 'm3', from: 'user', text: '¿Cuánto tarda el envío?', time: '09:05' },
      { id: 'm4', from: 'bot', text: 'Nuestros envíos tardan 3-5 días hábiles a todo el país. 📦', time: '09:05' },
    ],
  },
  {
    id: '3',
    platform: 'instagram',
    userName: 'Laura Martinez',
    lastMessage: 'Perfecto, muchas gracias!',
    lastTime: '1h ago',
    unread: 0,
    messages: [
      { id: 'm1', from: 'user', text: '¿Tienen en color rojo?', time: '08:00' },
      { id: 'm2', from: 'bot', text: 'Sí, tenemos en rojo! Aquí el link: tienda.com/rojo', time: '08:01' },
      { id: 'm3', from: 'user', text: 'Perfecto, muchas gracias!', time: '08:05' },
    ],
  },
  {
    id: '4',
    platform: 'facebook',
    userName: 'Pedro Vega',
    lastMessage: 'Ok, lo voy a pensar',
    lastTime: '3h ago',
    unread: 0,
    messages: [
      { id: 'm1', from: 'user', text: '¿Aceptan pagos en cuotas?', time: '06:00' },
      { id: 'm2', from: 'bot', text: 'Sí, aceptamos hasta 12 cuotas sin interés con todas las tarjetas. 💳', time: '06:01' },
      { id: 'm3', from: 'user', text: 'Ok, lo voy a pensar', time: '06:10' },
    ],
  },
]

const DEMO_PRODUCTS = [
  { id: 'p1', name: 'Remera Clásica', price: 2500, currency: 'ARS', category: 'Ropa', link: 'tienda.com/remera' },
  { id: 'p2', name: 'Jean Slim', price: 5500, currency: 'ARS', category: 'Ropa', link: 'tienda.com/jean' },
  { id: 'p3', name: 'Zapatillas Urbanas', price: 12000, currency: 'ARS', category: 'Calzado', link: 'tienda.com/zapatillas' },
]

export default function Messages() {
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState('1')
  const [mobileShowChat, setMobileShowChat] = useState(false)
  const [search, setSearch] = useState('')
  const [platformFilter, setPlatformFilter] = useState('all')
  const [dateFilter, setDateFilter] = useState('all')
  const [crmFilter, setCrmFilter] = useState('all')
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [inputText, setInputText] = useState('')
  const [messageError, setMessageError] = useState('')
  const [suggesting, setSuggesting] = useState(false)
  const [sending, setSending] = useState(false)
  const [showCatalog, setShowCatalog] = useState(false)
  const [composerMode, setComposerMode] = useState('message') // 'message' | 'note'
  const [showQuickReplies, setShowQuickReplies] = useState(false)
  const [newQuickTitle, setNewQuickTitle] = useState('')
  const [newQuickText, setNewQuickText] = useState('')
  const [expiringOnly, setExpiringOnly] = useState(false)
  const [showOrderPanel, setShowOrderPanel] = useState(false)
  const [newLabelName, setNewLabelName] = useState('')
  const [newLabelColor, setNewLabelColor] = useState('#7c3aed')
  const [localMessages, setLocalMessages] = useState({})
  const messagesEndRef = useRef(null)
  const prevLatestActivityRef = useRef(null)
  const [searchParams] = useSearchParams()
  const requestedConversationId = searchParams.get('conversation') || ''
  const requestedPlatform = searchParams.get('platform') || 'instagram'

  // Coming from the Comments page: open that person's chat directly.
  useEffect(() => {
    if (!requestedConversationId) return
    setSelectedId(requestedConversationId)
    setMobileShowChat(true)
  }, [requestedConversationId])

  const { data: conversations } = useQuery({
    queryKey: ['conversations'],
    queryFn: () => api.get('/messages/conversations').then((r) => r.data?.data ?? r.data),
    placeholderData: DEMO_CONVERSATIONS,
    refetchInterval: 10_000,
  })

  const { data: metaConfig } = useQuery({
    queryKey: ['meta-config'],
    queryFn: () => api.get('/auth/meta-config').then((r) => r.data?.data ?? r.data),
    refetchInterval: 60_000,
  })

  useEffect(() => {
    if (!Array.isArray(conversations) || conversations.length === 0) return
    const latest = conversations[0]?.lastActivity
    if (latest && prevLatestActivityRef.current && latest !== prevLatestActivityRef.current) {
      if (soundEnabled) playNotificationChime()
    }
    if (latest) prevLatestActivityRef.current = latest
  }, [conversations, soundEnabled])

  const crmMutation = useMutation({
    mutationFn: ({ id, updates }) => api.put(`/messages/conversations/${id}/crm`, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['conversations'] })
      queryClient.invalidateQueries({ queryKey: ['conversation', activeId] })
    },
  })

  const { data: catalogData } = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.get('/catalog').then((r) => r.data?.data ?? r.data),
    placeholderData: DEMO_PRODUCTS,
  })

  const { data: quickReplies = [] } = useQuery({
    queryKey: ['quick-replies'],
    queryFn: () => api.get('/messages/quick-replies').then((r) => r.data?.data ?? []),
  })

  const { data: customLabels = [] } = useQuery({
    queryKey: ['custom-labels'],
    queryFn: () => api.get('/messages/labels').then((r) => r.data?.data ?? []),
  })

  const list = Array.isArray(conversations) ? conversations : DEMO_CONVERSATIONS
  const productsList = Array.isArray(catalogData) ? catalogData : DEMO_PRODUCTS
  const filtered = list.filter((c) => {
    const matchesSearch = (c.userName || 'Usuario').toLowerCase().includes(search.toLowerCase())
    const matchesPlatform = platformFilter === 'all' || c.platform === platformFilter
    const matchesCrm = crmFilter === 'all' || (c.crmStatus || 'new') === crmFilter
    let matchesDate = true
    if (dateFilter !== 'all' && c.lastActivity) {
      const actDate = new Date(c.lastActivity)
      const now = new Date()
      if (dateFilter === 'today') {
        matchesDate = actDate.toDateString() === now.toDateString()
      } else if (dateFilter === '7d') {
        matchesDate = now - actDate <= 7 * 24 * 60 * 60 * 1000
      } else if (dateFilter === '30d') {
        matchesDate = now - actDate <= 30 * 24 * 60 * 60 * 1000
      }
    }
    return matchesSearch && matchesPlatform && matchesCrm && matchesDate
  })
  const selected =
    list.find((c) => (c._id || c.id) === selectedId) ||
    (selectedId && !['1', '2', '3', '4'].includes(selectedId)
      ? { _id: selectedId, platform: requestedPlatform, userName: 'Chat', messages: [] }
      : list[0])
  const activeId = selected?._id || selected?.id || selectedId

  const { data: activeConversation } = useQuery({
    queryKey: ['conversation', activeId],
    queryFn: () => api.get(`/messages/conversations/${activeId}`).then((r) => r.data?.data ?? r.data),
    enabled: Boolean(activeId && !['1', '2', '3', '4'].includes(activeId)),
    // The conversation list refresh alone does not refresh its selected thread.
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  })

  const rawMessages = localMessages[activeId] || activeConversation?.messages || selected?.messages || []
  const messages = rawMessages.map((m, idx) => ({
    id: m._id || m.id || `msg_${idx}`,
    from: m.from || (m.role === 'note' ? 'note' : m.role === 'assistant' ? 'bot' : 'user'),
    text: m.text || m.content || '',
    mediaUrl: m.mediaUrl || null,
    time: m.time || (m.timestamp ? new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''),
  }))

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length])

  const handleSuggest = async () => {
    setSuggesting(true)
    try {
      const res = await api.post(`/messages/conversations/${activeId}/ai-suggest`)
      setInputText(res.data?.data?.suggestion || res.data?.suggestion || '¡Hola! ¿En qué te puedo ayudar hoy? 😊')
    } catch {
      setInputText('¡Hola! ¿En qué te puedo ayudar hoy? 😊')
    } finally {
      setSuggesting(false)
    }
  }

  const clearLocalMessagesFor = (conversationId) => {
    setLocalMessages((prev) => {
      if (!prev[conversationId]) return prev
      const next = { ...prev }
      delete next[conversationId]
      return next
    })
  }

  const refreshConversation = async (conversationId) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['conversation', conversationId] }),
      queryClient.invalidateQueries({ queryKey: ['conversations'] }),
    ])
  }

  const handleSend = async () => {
    if (!inputText.trim()) return
    const text = inputText.trim()
    const newMsg = { id: `m${Date.now()}`, role: 'assistant', content: text, timestamp: new Date() }
    setMessageError('')
    setLocalMessages((prev) => ({
      ...prev,
      [activeId]: [...(prev[activeId] || activeConversation?.messages || selected?.messages || []), newMsg],
    }))
    setInputText('')
    setSending(true)
    try {
      if (composerMode === 'note') {
        await api.post(`/messages/conversations/${activeId}/notes`, { text })
      } else {
        await api.post(`/messages/conversations/${activeId}/reply`, { message: text })
      }
      clearLocalMessagesFor(activeId)
      await refreshConversation(activeId)
    } catch (error) {
      clearLocalMessagesFor(activeId)
      setMessageError(error?.response?.data?.error || 'No se pudo enviar el mensaje. Intenta de nuevo.')
      await refreshConversation(activeId)
    } finally {
      setSending(false)
    }
  }

  const handleSendProduct = async (product) => {
    const text = `📦 ${product.name} - $${Number(product.price || 0).toLocaleString()} ${product.currency || 'USD'}${product.link ? `\n🔗 ${product.link}` : ''}`
    const newMsg = { id: `m${Date.now()}`, role: 'assistant', content: text, timestamp: new Date() }
    setMessageError('')
    setLocalMessages((prev) => ({
      ...prev,
      [activeId]: [...(prev[activeId] || activeConversation?.messages || selected?.messages || []), newMsg],
    }))
    setShowCatalog(false)
    try {
      await api.post(`/messages/conversations/${activeId}/reply`, { message: text })
      clearLocalMessagesFor(activeId)
      await refreshConversation(activeId)
    } catch (error) {
      clearLocalMessagesFor(activeId)
      setMessageError(error?.response?.data?.error || 'No se pudo enviar el producto. Intenta de nuevo.')
      await refreshConversation(activeId)
    }
  }

  const handleSendFullCatalog = async () => {
    setShowCatalog(false)
    setMessageError('')
    try {
      await api.post(`/messages/conversations/${activeId}/catalog`)
      await refreshConversation(activeId)
    } catch (error) {
      setMessageError(error?.response?.data?.error || 'No se pudo enviar el catálogo. Intenta de nuevo.')
    }
  }

  return (
    <div className="flex h-full">
      {/* Left panel: conversation list */}
      <div className={`${mobileShowChat ? 'hidden md:flex' : 'flex'} w-full md:w-80 lg:w-96 flex-shrink-0 border-r border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 flex-col`}>
        <div className="p-4 border-b border-gray-100 dark:border-gray-800 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">Messages</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSoundEnabled((s) => !s)}
                title={soundEnabled ? 'Sonido activado' : 'Sonido silenciado'}
                className={`p-1.5 rounded-lg text-xs transition-colors ${
                  soundEnabled
                    ? 'bg-purple-50 text-purple-600 dark:bg-purple-900/30 dark:text-purple-300'
                    : 'bg-gray-100 text-gray-400 dark:bg-gray-800'
                }`}
              >
                <Bell size={14} />
              </button>
              <span className="text-xs text-gray-400">{filtered.length} chats</span>
            </div>
          </div>

          {metaConfig &&
            metaConfig.page?.configured &&
            (!metaConfig.instagramAccountId?.configured || !metaConfig.lastWebhookAt) && (
              <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs space-y-1.5">
                <div className="flex items-start gap-2">
                  <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      Esta cuenta no está recibiendo chats de Instagram
                    </p>
                    {!metaConfig.instagramAccountId?.configured && (
                      <p>La Fanpage conectada no tiene un Instagram profesional vinculado.</p>
                    )}
                    {!metaConfig.lastWebhookAt && (
                      <p>Meta todavía no ha enviado ningún evento a esta cuenta.</p>
                    )}
                  </div>
                </div>
                <Link
                  to="/settings"
                  className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
                >
                  Revisar conexión en Settings →
                </Link>
              </div>
            )}

          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="Buscar por nombre..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 text-sm text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
          </div>
          <div className="flex items-center gap-2">
            <div className="flex flex-1 gap-1 bg-gray-100 dark:bg-gray-800 p-1 rounded-xl">
              {[
                { id: 'all', label: 'Todas' },
                { id: 'instagram', label: 'IG' },
                { id: 'facebook', label: 'FB' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPlatformFilter(p.id)}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    platformFilter === p.id
                      ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                      : 'text-gray-500 dark:text-gray-400'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-gray-100 dark:bg-gray-800 text-xs font-medium text-gray-700 dark:text-gray-300 focus:outline-none focus:ring-2 focus:ring-purple-500"
            >
              <option value="all">Todas las fechas</option>
              <option value="today">Hoy</option>
              <option value="7d">Últimos 7 días</option>
              <option value="30d">Últimos 30 días</option>
            </select>
          </div>
          <div className="flex gap-1 overflow-x-auto pb-0.5">
            {[{ id: 'all', label: 'Todos' }, ...CRM_STAGES].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setCrmFilter(st.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  crmFilter === st.id
                    ? 'bg-purple-600 text-white'
                    : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>

        <ul className="flex-1 overflow-y-auto divide-y divide-gray-50 dark:divide-gray-800">
          {filtered.map((conv) => {
            const convId = conv._id || conv.id
            const userName = conv.userName || 'Usuario'
            const lastTime = conv.lastTime || (conv.lastActivity ? new Date(conv.lastActivity).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '')
            return (
              <li key={convId}>
                <button
                  onClick={() => {
                    setSelectedId(convId)
                    setMobileShowChat(true)
                  }}
                  className={`w-full flex items-center gap-3 px-4 py-3.5 text-left transition-colors ${
                    activeId === convId
                      ? 'bg-purple-50 dark:bg-purple-900/20'
                      : 'hover:bg-gray-50 dark:hover:bg-gray-800'
                  }`}
                >
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center text-white font-bold text-sm flex-shrink-0">
                    {userName[0]}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-gray-900 dark:text-white truncate">{userName}</span>
                      <span className="text-xs text-gray-400 ml-2 flex-shrink-0">{lastTime}</span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <PlatformBadge platform={conv.platform} size="xs" />
                      {(() => {
                        const st = CRM_STAGES.find((s) => s.id === (conv.crmStatus || 'new')) || CRM_STAGES[0]
                        return (
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${st.cls}`}>
                            {st.label}
                          </span>
                        )
                      })()}
                      {conv.aiPaused && (
                        <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                          ⏸ IA
                        </span>
                      )}
                    </div>
                  </div>
                  {conv.unread > 0 && (
                    <span className="ml-1 w-5 h-5 rounded-full bg-purple-500 text-white text-xs flex items-center justify-center font-bold flex-shrink-0">
                      {conv.unread}
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      {/* Right panel: conversation view */}
      {selected ? (
        <div className={`${mobileShowChat ? 'flex' : 'hidden md:flex'} flex-1 flex-col bg-gray-50 dark:bg-gray-950 min-w-0`}>
          {/* Header */}
          <div className="flex items-center gap-3 px-4 sm:px-6 py-4 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 shadow-sm">
            <button
              type="button"
              onClick={() => setMobileShowChat(false)}
              className="md:hidden px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200"
            >
              ← Volver
            </button>
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center text-white font-bold">
              {selected.userName[0]}
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-gray-900 dark:text-white truncate">{selected.userName}</p>
              <div className="flex items-center gap-2 flex-wrap">
                <PlatformBadge platform={selected.platform} />
                {(() => {
                  const ws = activeConversation?.windowStatus || selected?.windowStatus
                  if (!ws) return <span className="text-xs text-green-500 font-medium">● Online</span>
                  if (!ws.isWindowOpen) {
                    return (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300 font-semibold">
                        Ventana cerrada (&gt;24h)
                      </span>
                    )
                  }
                  const hrs = Math.floor((ws.remainingMs || 0) / (60 * 60 * 1000))
                  const mins = Math.floor(((ws.remainingMs || 0) % (60 * 60 * 1000)) / 60000)
                  const isSoon = hrs < 4
                  return (
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${
                        isSoon
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                      }`}
                    >
                      Ventana: {hrs > 0 ? `${hrs}h` : `${mins}m`}
                    </span>
                  )
                })()}
              </div>
            </div>
            {!['1', '2', '3', '4'].includes(activeId) && (
              <div className="flex items-center gap-2 flex-shrink-0">
                <select
                  value={activeConversation?.crmStatus || selected.crmStatus || 'new'}
                  onChange={(e) =>
                    crmMutation.mutate({ id: activeId, updates: { crmStatus: e.target.value } })
                  }
                  className="px-2.5 py-1.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs font-semibold text-gray-700 dark:text-gray-200"
                >
                  {CRM_STAGES.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    crmMutation.mutate({
                      id: activeId,
                      updates: { aiPaused: !(activeConversation?.aiPaused ?? selected.aiPaused) },
                    })
                  }
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                    activeConversation?.aiPaused ?? selected.aiPaused
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                      : 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
                  }`}
                >
                  {activeConversation?.aiPaused ?? selected.aiPaused ? (
                    <>
                      <PlayCircle size={14} /> IA Pausada
                    </>
                  ) : (
                    <>
                      <PauseCircle size={14} /> IA Activa
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setShowOrderPanel((v) => !v)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                    showOrderPanel
                      ? 'bg-purple-600 text-white border-purple-600'
                      : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                  }`}
                >
                  📋 Pedido
                </button>
              </div>
            )}
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
            {messages.map((msg) => {
              if (msg.from === 'note') {
                return (
                  <div key={msg.id} className="flex justify-center">
                    <div className="max-w-md w-full px-4 py-2 rounded-xl text-xs bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200">
                      <span className="font-bold uppercase tracking-wide text-[10px] mr-2">📝 Nota interna</span>
                      <span className="whitespace-pre-wrap">{msg.text}</span>
                      <span className="ml-2 text-[10px] opacity-70">{msg.time}</span>
                    </div>
                  </div>
                )
              }
              return (
              <div key={msg.id} className={`flex ${msg.from === 'bot' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-sm px-4 py-2.5 rounded-2xl text-sm shadow-sm ${
                    msg.from === 'bot'
                      ? 'bg-purple-500 text-white rounded-br-sm'
                      : 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white border border-gray-100 dark:border-gray-700 rounded-bl-sm'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{msg.text}</p>
                  {msg.mediaUrl && (
                    <div className="mt-2">
                      {/\.(mp4|webm|mov)(\?|$)/i.test(msg.mediaUrl) ? (
                        <video src={msg.mediaUrl} controls className="max-w-full rounded-lg max-h-48" />
                      ) : /\.(mp3|ogg|wav|m4a|webm)(\?|$)/i.test(msg.mediaUrl) && msg.text.includes('Nota de voz') ? (
                        <audio src={msg.mediaUrl} controls className="w-full max-w-[240px]" />
                      ) : (
                        <img src={msg.mediaUrl} alt="" className="max-w-full rounded-lg max-h-48 object-cover" />
                      )}
                    </div>
                  )}
                  <p className={`text-xs mt-1 ${msg.from === 'bot' ? 'text-purple-200' : 'text-gray-400'}`}>
                    {msg.time}
                  </p>
                </div>
              </div>
              )
            })}
            <div ref={messagesEndRef} />
          </div>

          {/* Input area */}
          <div className="px-6 py-4 bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800">
            {messageError && (
              <p className="mb-2 rounded-lg bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {messageError}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <div className="inline-flex rounded-lg bg-gray-100 dark:bg-gray-800 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setComposerMode('message')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                    composerMode === 'message'
                      ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                      : 'text-gray-500 dark:text-gray-400'
                  }`}
                >
                  Mensaje
                </button>
                <button
                  type="button"
                  onClick={() => setComposerMode('note')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                    composerMode === 'note'
                      ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 shadow-sm'
                      : 'text-gray-500 dark:text-gray-400'
                  }`}
                >
                  📝 Nota interna
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowQuickReplies(true)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 text-xs font-medium hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
              >
                / Respuestas rápidas
              </button>
              <button
                onClick={handleSuggest}
                disabled={suggesting}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400 text-xs font-medium hover:bg-purple-100 dark:hover:bg-purple-900/40 transition-colors"
              >
                {suggesting ? <Loader2 size={12} className="animate-spin" /> : <Bot size={12} />}
                AI Suggest
              </button>
              <button
                onClick={() => setShowCatalog(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-50 dark:bg-orange-900/20 text-orange-600 dark:text-orange-400 text-xs font-medium hover:bg-orange-100 dark:hover:bg-orange-900/40 transition-colors"
              >
                <ShoppingBag size={12} />
                Send Catalog
              </button>
              <MediaComposerControls
                conversationId={!['1', '2', '3', '4'].includes(activeId) ? activeId : null}
                onSent={() => refreshConversation(activeId)}
                onError={(errMsg) => setMessageError(errMsg)}
              />
            </div>
            <div className="flex gap-3">
              <textarea
                value={inputText}
                onChange={(e) => { setInputText(e.target.value); setMessageError('') }}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend() } }}
                placeholder={
                  composerMode === 'note'
                    ? 'Escribe una nota interna para tu equipo (no se envía al cliente)...'
                    : 'Escribe un mensaje... (Enter para enviar)'
                }
                rows={2}
                className={`flex-1 px-4 py-2.5 rounded-xl border text-sm text-gray-900 dark:text-white placeholder-gray-400 resize-none focus:outline-none focus:ring-2 ${
                  composerMode === 'note'
                    ? 'border-amber-300 dark:border-amber-700 bg-amber-50/50 dark:bg-amber-950/20 focus:ring-amber-500'
                    : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 focus:ring-purple-500'
                }`}
              />
              <button
                onClick={handleSend}
                disabled={sending || !inputText.trim()}
                className="px-4 rounded-xl bg-purple-500 text-white hover:bg-purple-600 transition-colors disabled:opacity-40 flex items-center justify-center"
              >
                {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center text-gray-400">
          <MessageCircle size={48} className="mb-3 opacity-30" />
          <p className="text-sm">Select a conversation to start</p>
        </div>
      )}

      {/* Right contextual panel: Order summary & Custom Labels */}
      {selected && showOrderPanel && !['1', '2', '3', '4'].includes(activeId) && (() => {
        const lead = activeConversation?.metadata?.leadForm || {}
        const convLabels = activeConversation?.labels || selected?.labels || []
        const toggleLabel = async (labelName) => {
          const next = convLabels.includes(labelName)
            ? convLabels.filter((l) => l !== labelName)
            : [...convLabels, labelName]
          await api.put(`/messages/conversations/${activeId}/labels`, { labels: next })
          await refreshConversation(activeId)
        }
        return (
          <aside className="hidden lg:flex w-80 flex-col bg-white dark:bg-gray-900 border-l border-gray-200 dark:border-gray-800 overflow-y-auto p-4 space-y-5 flex-shrink-0">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">El Pedido &amp; Etiquetas</h3>
              <button
                type="button"
                onClick={() => setShowOrderPanel(false)}
                className="text-xs text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
              >
                ✕
              </button>
            </div>

            {/* LeadForm / Order Data */}
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 space-y-2 text-xs">
              <p className="font-bold text-gray-800 dark:text-gray-100">Datos detectados por la IA</p>
              {[
                ['Producto', lead.productName],
                ['Nombre', lead.name],
                ['Teléfono', lead.phone],
                ['Cédula', lead.cedula],
                ['Ciudad', lead.city],
                ['Tipo envío', lead.deliveryScope === 'local' ? 'Local' : lead.deliveryScope === 'national' ? 'Nacional' : ''],
                ['Transportadora', lead.carrier],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-2">
                  <span className="text-gray-500 dark:text-gray-400">{label}:</span>
                  <span className="font-semibold text-gray-900 dark:text-white text-right">
                    {value || <span className="text-gray-400 font-normal">Pendiente</span>}
                  </span>
                </div>
              ))}
              {lead.mapsUrl && (
                <div className="pt-1 border-t border-gray-200 dark:border-gray-700">
                  <a
                    href={lead.mapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-purple-600 dark:text-purple-400 font-semibold underline break-all"
                  >
                    📍 Ver Pin de Google Maps
                  </a>
                </div>
              )}
              {lead.orderCreated && (
                <p className="pt-1 text-emerald-700 dark:text-emerald-300 font-semibold">
                  ✅ Pedido creado en /orders
                </p>
              )}
            </div>

            {/* Custom Labels (user-defined) */}
            <div className="space-y-2.5">
              <p className="text-xs font-bold text-gray-800 dark:text-gray-100">Etiquetas del chat</p>
              <div className="flex flex-wrap gap-1.5">
                {customLabels.length === 0 && (
                  <p className="text-[11px] text-gray-400">
                    Aún no has creado etiquetas. Crea la tuya abajo.
                  </p>
                )}
                {customLabels.map((lbl) => {
                  const active = convLabels.includes(lbl.name)
                  return (
                    <div key={lbl._id} className="inline-flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => toggleLabel(lbl.name)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
                          active ? 'text-white border-transparent' : 'bg-transparent text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-700'
                        }`}
                        style={active ? { backgroundColor: lbl.color || '#7c3aed' } : undefined}
                      >
                        {lbl.name}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.delete(`/messages/labels/${lbl._id}`)
                          queryClient.invalidateQueries({ queryKey: ['custom-labels'] })
                        }}
                        className="text-[10px] text-gray-400 hover:text-red-500 px-0.5"
                        title="Eliminar etiqueta"
                      >
                        ×
                      </button>
                    </div>
                  )
                })}
              </div>

              <div className="flex items-center gap-1.5 pt-2 border-t border-gray-100 dark:border-gray-800">
                <input
                  type="color"
                  value={newLabelColor}
                  onChange={(e) => setNewLabelColor(e.target.value)}
                  className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent p-0"
                  title="Color"
                />
                <input
                  type="text"
                  value={newLabelName}
                  onChange={(e) => setNewLabelName(e.target.value)}
                  placeholder="Nueva etiqueta..."
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={!newLabelName.trim()}
                  onClick={async () => {
                    await api.post('/messages/labels', {
                      name: newLabelName.trim(),
                      color: newLabelColor,
                    })
                    setNewLabelName('')
                    queryClient.invalidateQueries({ queryKey: ['custom-labels'] })
                  }}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-40"
                >
                  +
                </button>
              </div>
            </div>
          </aside>
        )
      })()}

      {/* Catalog modal */}
      {showCatalog && (
        <Modal title="Send a Product" onClose={() => setShowCatalog(false)}>
          <div className="space-y-3">
            <button
              onClick={handleSendFullCatalog}
              className="w-full py-2.5 rounded-xl bg-orange-500 text-white text-xs font-semibold hover:bg-orange-600 transition-colors flex items-center justify-center gap-2"
            >
              <ShoppingBag size={14} />
              Enviar Catálogo Completo
            </button>
            {productsList.map((p) => (
              <div key={p._id || p.id} className="flex items-center justify-between p-4 rounded-xl border border-gray-100 dark:border-gray-800 hover:border-purple-300 dark:hover:border-purple-700 transition-colors">
                <div>
                  <p className="font-semibold text-gray-900 dark:text-white text-sm">{p.name}</p>
                  <p className="text-xs text-gray-500">{p.category} · ${Number(p.price || 0).toLocaleString()} {p.currency}</p>
                </div>
                <button
                  onClick={() => handleSendProduct(p)}
                  className="px-3 py-1.5 rounded-lg bg-purple-500 text-white text-xs font-medium hover:bg-purple-600 transition-colors flex items-center gap-1.5"
                >
                  <Send size={12} />
                  Send
                </button>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {/* Quick Replies modal */}
      {showQuickReplies && (
        <Modal title="Respuestas rápidas (/)" onClose={() => setShowQuickReplies(false)}>
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 space-y-2">
              <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                Nueva respuesta rápida (variables: {'{{nombre}}'}, {'{{pedido}}'})
              </p>
              <input
                type="text"
                value={newQuickTitle}
                onChange={(e) => setNewQuickTitle(e.target.value)}
                placeholder="Título (ej: Saludo inicial)"
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
              />
              <textarea
                rows={2}
                value={newQuickText}
                onChange={(e) => setNewQuickText(e.target.value)}
                placeholder="Ej: ¡Hola {{nombre}}! Con gusto te ayudo con tu pedido..."
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
              />
              <button
                type="button"
                disabled={!newQuickTitle.trim() || !newQuickText.trim()}
                onClick={async () => {
                  await api.post('/messages/quick-replies', {
                    title: newQuickTitle.trim(),
                    text: newQuickText.trim(),
                  })
                  setNewQuickTitle('')
                  setNewQuickText('')
                  queryClient.invalidateQueries({ queryKey: ['quick-replies'] })
                }}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50"
              >
                + Guardar respuesta rápida
              </button>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              {quickReplies.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-4">
                  Aún no tienes respuestas rápidas guardadas.
                </p>
              ) : (
                quickReplies.map((qr) => (
                  <div
                    key={qr._id}
                    className="flex items-start justify-between gap-2 p-3 rounded-xl border border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/40"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const nombre = selected?.userName || 'cliente'
                        const pedido = activeConversation?.metadata?.leadForm?.productName || 'tu pedido'
                        const resolved = qr.text
                          .replace(/\{\{nombre\}\}/gi, nombre)
                          .replace(/\{\{pedido\}\}/gi, pedido)
                        setInputText(resolved)
                        setShowQuickReplies(false)
                      }}
                      className="text-left flex-1 min-w-0"
                    >
                      <p className="text-xs font-bold text-gray-900 dark:text-white">{qr.title}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400 line-clamp-2 mt-0.5">
                        {qr.text}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.delete(`/messages/quick-replies/${qr._id}`)
                        queryClient.invalidateQueries({ queryKey: ['quick-replies'] })
                      }}
                      className="text-xs text-red-500 hover:text-red-700 px-1.5 py-0.5"
                    >
                      ✕
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
