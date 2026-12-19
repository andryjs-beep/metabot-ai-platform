import { useState, useEffect, useRef } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Send,
  Bot,
  ShoppingBag,
  Search,
  Loader2,
  PauseCircle,
  PlayCircle,
  Settings2,
  MessageCircle,
  UserCheck,
  Clock,
  CheckCircle2,
  X,
} from 'lucide-react'
import { api } from '../api/client.js'
import MediaComposerControls from '../components/MediaComposerControls.jsx'

const CRM_STAGES = [
  { id: 'new', label: 'Nuevo' },
  { id: 'interested', label: 'Interesado' },
  { id: 'paid', label: 'Pagado' },
  { id: 'closed', label: 'Cerrado' },
]

export default function WhatsAppHub() {
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState(null)
  const [mobileShowChat, setMobileShowChat] = useState(false)
  const [search, setSearch] = useState('')
  const [filterMode, setFilterMode] = useState('all') // 'all' | 'human' | 'expiring'
  const [composerMode, setComposerMode] = useState('message') // 'message' | 'note'
  const [inputText, setInputText] = useState('')
  const [messageError, setMessageError] = useState('')
  const [sending, setSending] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  const [showOrderPanel, setShowOrderPanel] = useState(false)
  const [showQuickReplies, setShowQuickReplies] = useState(false)
  const [showCatalog, setShowCatalog] = useState(false)
  const [showConfigModal, setShowConfigModal] = useState(false)
  const [newQuickTitle, setNewQuickTitle] = useState('')
  const [newQuickText, setNewQuickText] = useState('')
  const [newLabelName, setNewLabelName] = useState('')
  const [newLabelColor, setNewLabelColor] = useState('#16a34a')
  const [waForm, setWaForm] = useState({
    whatsappPhoneNumberId: '',
    whatsappBusinessAccountId: '',
    whatsappDisplayPhone: '',
    whatsappAccessToken: '',
    whatsappAutoReply: true,
  })
  const messagesEndRef = useRef(null)

  const { data: botConfig } = useQuery({
    queryKey: ['bot-config'],
    queryFn: () => api.get('/config').then((r) => r.data?.data ?? r.data),
  })

  useEffect(() => {
    if (!botConfig) return
    setWaForm((prev) => ({
      ...prev,
      whatsappPhoneNumberId: botConfig.whatsappPhoneNumberId || '',
      whatsappBusinessAccountId: botConfig.whatsappBusinessAccountId || '',
      whatsappDisplayPhone: botConfig.whatsappDisplayPhone || '',
      whatsappAutoReply: botConfig.whatsappAutoReply !== false,
    }))
  }, [botConfig])

  const { data: conversations = [] } = useQuery({
    queryKey: ['whatsapp-conversations'],
    queryFn: () =>
      api
        .get('/messages/conversations', { params: { platform: 'whatsapp', limit: 50 } })
        .then((r) => r.data?.data ?? []),
    refetchInterval: 8_000,
  })

  const filtered = conversations.filter((c) => {
    if (filterMode === 'human' && !c.aiPaused) return false
    if (filterMode === 'expiring') {
      const ws = c.windowStatus
      if (!ws?.isWindowOpen || ws.remainingMs > 4 * 60 * 60 * 1000) return false
    }
    if (search.trim()) {
      const q = search.toLowerCase()
      return (
        (c.userName || '').toLowerCase().includes(q) ||
        (c.userId || '').toLowerCase().includes(q)
      )
    }
    return true
  })

  const activeId = selectedId || filtered[0]?._id || null
  const selected = conversations.find((c) => c._id === activeId) || null

  const { data: activeConversation } = useQuery({
    queryKey: ['conversation', activeId],
    queryFn: () => api.get(`/messages/conversations/${activeId}`).then((r) => r.data?.data),
    enabled: Boolean(activeId),
    refetchInterval: 6_000,
  })

  const { data: quickReplies = [] } = useQuery({
    queryKey: ['quick-replies'],
    queryFn: () => api.get('/messages/quick-replies').then((r) => r.data?.data ?? []),
  })

  const { data: customLabels = [] } = useQuery({
    queryKey: ['custom-labels'],
    queryFn: () => api.get('/messages/labels').then((r) => r.data?.data ?? []),
  })

  const { data: catalogData = [] } = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.get('/catalog').then((r) => r.data?.data ?? []),
  })

  const crmMutation = useMutation({
    mutationFn: ({ id, updates }) => api.put(`/messages/conversations/${id}/crm`, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations'] })
      queryClient.invalidateQueries({ queryKey: ['conversation', activeId] })
    },
  })

  const saveWaConfig = useMutation({
    mutationFn: (payload) => api.put('/config', payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bot-config'] })
      setShowConfigModal(false)
    },
  })

  const messages = (activeConversation?.messages || []).map((m, idx) => ({
    id: m._id || `wa_${idx}`,
    role: m.role,
    text: m.content || '',
    mediaUrl: m.mediaUrl || null,
    time: m.timestamp
      ? new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '',
  }))

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length])

  const refreshChat = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['conversation', activeId] }),
      queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations'] }),
    ])
  }

  const handleSend = async () => {
    if (!inputText.trim() || !activeId) return
    const text = inputText.trim()
    setInputText('')
    setMessageError('')
    setSending(true)
    try {
      if (composerMode === 'note') {
        await api.post(`/messages/conversations/${activeId}/notes`, { text })
      } else {
        await api.post(`/messages/conversations/${activeId}/reply`, { message: text })
      }
      await refreshChat()
    } catch (err) {
      setMessageError(err?.response?.data?.error || 'No se pudo enviar el mensaje.')
    } finally {
      setSending(false)
    }
  }

  const handleSuggest = async () => {
    if (!activeId) return
    setSuggesting(true)
    try {
      const res = await api.post(`/messages/conversations/${activeId}/ai-suggest`)
      setInputText(res.data?.data?.suggestion || '')
    } catch {
      setMessageError('No se pudo generar sugerencia.')
    } finally {
      setSuggesting(false)
    }
  }

  const humanCount = conversations.filter((c) => c.aiPaused).length
  const isConnected = Boolean(botConfig?.whatsappPhoneNumberId)

  return (
    <div className="flex flex-col h-full bg-gray-50 dark:bg-gray-950">
      {/* Top WhatsApp Command Bar */}
      <header className="px-4 sm:px-6 py-3 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <MessageCircle size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-gray-900 dark:text-white">WhatsApp IA</h1>
              {isConnected ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                  <CheckCircle2 size={11} />
                  {botConfig.whatsappDisplayPhone || botConfig.whatsappPhoneNumberId}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                  Sin conectar
                </span>
              )}
            </div>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              {conversations.length} chats · {humanCount} en atención humana
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowConfigModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700"
          >
            <Settings2 size={14} />
            Configurar WhatsApp
          </button>
        </div>
      </header>

      {/* Main 3-Pane Responsive Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Pane: Chats */}
        <div
          className={`${
            mobileShowChat ? 'hidden md:flex' : 'flex'
          } w-full md:w-80 flex-col bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 flex-shrink-0`}
        >
          <div className="p-3 space-y-2.5 border-b border-gray-100 dark:border-gray-800">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nombre o número..."
                className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
              />
            </div>
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              {[
                { id: 'all', label: 'Todos' },
                { id: 'human', label: `Humano (${humanCount})` },
                { id: 'expiring', label: 'Por vencer' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    filterMode === tab.id
                      ? 'bg-emerald-600 text-white'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-800/60">
            {filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-gray-400">
                {isConnected
                  ? 'No hay conversaciones de WhatsApp en este filtro.'
                  : 'Conecta tu número de WhatsApp Cloud API arriba para recibir chats.'}
              </div>
            ) : (
              filtered.map((c) => {
                const isSelected = c._id === activeId
                const ws = c.windowStatus
                return (
                  <button
                    key={c._id}
                    type="button"
                    onClick={() => {
                      setSelectedId(c._id)
                      setMobileShowChat(true)
                    }}
                    className={`w-full text-left p-3.5 transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/50 ${
                      isSelected ? 'bg-emerald-50/70 dark:bg-emerald-950/30' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-gray-900 dark:text-white truncate">
                        {c.userName || c.userId}
                      </span>
                      <span className="text-[10px] text-gray-400 shrink-0">
                        {c.lastActivity
                          ? new Date(c.lastActivity).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                      <span className="text-[10px] text-gray-500">+{c.userId}</span>
                      {c.aiPaused && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 text-[10px] font-semibold">
                          Humano
                        </span>
                      )}
                      {ws && !ws.isWindowOpen && (
                        <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300 text-[10px] font-semibold">
                          &gt;24h
                        </span>
                      )}
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </div>

        {/* Center Pane: Chat Thread */}
        {selected ? (
          <div
            className={`${
              mobileShowChat ? 'flex' : 'hidden md:flex'
            } flex-1 flex-col min-w-0 bg-gray-50 dark:bg-gray-950`}
          >
            {/* Chat Header */}
            <div className="px-4 sm:px-6 py-3.5 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileShowChat(false)}
                  className="md:hidden px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200"
                >
                  ←
                </button>
                <div className="w-9 h-9 rounded-full bg-emerald-600 text-white font-bold flex items-center justify-center shrink-0">
                  {(selected.userName || 'W')[0].toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="font-semibold text-sm text-gray-900 dark:text-white truncate">
                    {selected.userName} <span className="text-xs font-normal text-gray-400">+{selected.userId}</span>
                  </p>
                  <div className="flex items-center gap-2 mt-0.5">
                    {(() => {
                      const ws = activeConversation?.windowStatus || selected?.windowStatus
                      if (!ws) return null
                      if (!ws.isWindowOpen) {
                        return (
                          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300 font-semibold">
                            <Clock size={11} /> Ventana cerrada (&gt;24h)
                          </span>
                        )
                      }
                      const hrs = Math.floor((ws.remainingMs || 0) / (60 * 60 * 1000))
                      return (
                        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 font-semibold">
                          <Clock size={11} /> Ventana: {hrs}h
                        </span>
                      )
                    })()}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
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
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                    activeConversation?.aiPaused ?? selected.aiPaused
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                  }`}
                >
                  {activeConversation?.aiPaused ?? selected.aiPaused ? (
                    <>
                      <PlayCircle size={14} /> Reactivar IA
                    </>
                  ) : (
                    <>
                      <UserCheck size={14} /> Tomar chat (Humano)
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShowOrderPanel((v) => !v)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                    showOrderPanel
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700'
                  }`}
                >
                  📋 Pedido
                </button>
              </div>
            </div>

            {/* Messages Timeline */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-3">
              {messages.map((msg) => {
                if (msg.role === 'note') {
                  return (
                    <div key={msg.id} className="flex justify-center">
                      <div className="max-w-md w-full px-4 py-2 rounded-xl text-xs bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200">
                        <span className="font-bold uppercase text-[10px] mr-2">📝 Nota interna</span>
                        <span className="whitespace-pre-wrap">{msg.text}</span>
                        <span className="ml-2 text-[10px] opacity-70">{msg.time}</span>
                      </div>
                    </div>
                  )
                }
                const isBot = msg.role === 'assistant'
                return (
                  <div key={msg.id} className={`flex ${isBot ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-sm px-4 py-2.5 rounded-2xl text-sm shadow-sm ${
                        isBot
                          ? 'bg-emerald-600 text-white rounded-br-sm'
                          : 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white border border-gray-100 dark:border-gray-700 rounded-bl-sm'
                      }`}
                    >
                      <p className="whitespace-pre-wrap">{msg.text}</p>
                      {msg.mediaUrl && (
                        <div className="mt-2">
                          {/\.(mp4|mov)(\?|$)/i.test(msg.mediaUrl) ? (
                            <video src={msg.mediaUrl} controls className="max-w-full rounded-lg max-h-48" />
                          ) : /\.(mp3|ogg|wav|m4a|webm)(\?|$)/i.test(msg.mediaUrl) && msg.text.includes('Nota de voz') ? (
                            <audio src={msg.mediaUrl} controls className="w-full max-w-[240px]" />
                          ) : (
                            <img src={msg.mediaUrl} alt="" className="max-w-full rounded-lg max-h-48 object-cover" />
                          )}
                        </div>
                      )}
                      <p className={`text-[11px] mt-1 ${isBot ? 'text-emerald-100' : 'text-gray-400'}`}>
                        {msg.time}
                      </p>
                    </div>
                  </div>
                )
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* Composer */}
            <div className="px-4 sm:px-6 py-3.5 bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800">
              {messageError && (
                <p className="mb-2 rounded-lg bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {messageError}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 mb-2.5">
                <div className="inline-flex rounded-lg bg-gray-100 dark:bg-gray-800 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setComposerMode('message')}
                    className={`px-2.5 py-1 rounded-md font-semibold ${
                      composerMode === 'message'
                        ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                        : 'text-gray-500'
                    }`}
                  >
                    Mensaje
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerMode('note')}
                    className={`px-2.5 py-1 rounded-md font-semibold ${
                      composerMode === 'note'
                        ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 shadow-sm'
                        : 'text-gray-500'
                    }`}
                  >
                    📝 Nota interna
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setShowQuickReplies(true)}
                  className="px-2.5 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 text-xs font-medium"
                >
                  / Respuestas rápidas
                </button>
                <button
                  type="button"
                  onClick={handleSuggest}
                  disabled={suggesting}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400 text-xs font-medium"
                >
                  {suggesting ? <Loader2 size={12} className="animate-spin" /> : <Bot size={12} />}
                  Sugerir IA
                </button>
                <button
                  type="button"
                  onClick={() => setShowCatalog(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-orange-50 dark:bg-orange-900/20 text-orange-600 dark:text-orange-400 text-xs font-medium"
                >
                  <ShoppingBag size={12} />
                  Catálogo
                </button>
                <MediaComposerControls
                  conversationId={activeId}
                  onSent={refreshChat}
                  onError={(errMsg) => setMessageError(errMsg)}
                />
              </div>

              <div className="flex gap-2.5">
                <textarea
                  rows={2}
                  value={inputText}
                  onChange={(e) => {
                    setInputText(e.target.value)
                    setMessageError('')
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      handleSend()
                    }
                  }}
                  placeholder={
                    composerMode === 'note'
                      ? 'Nota interna para tu equipo...'
                      : 'Escribe un mensaje de WhatsApp... (Enter para enviar)'
                  }
                  className="flex-1 px-3.5 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm text-gray-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={sending || !inputText.trim()}
                  className="px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40 flex items-center justify-center"
                >
                  {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="hidden md:flex flex-1 flex-col items-center justify-center text-gray-400">
            <MessageCircle size={48} className="mb-3 opacity-30" />
            <p className="text-sm">Selecciona un chat de WhatsApp para comenzar</p>
          </div>
        )}

        {/* Right Pane: Order & Custom Labels */}
        {selected && showOrderPanel && (() => {
          const lead = activeConversation?.metadata?.leadForm || {}
          const convLabels = activeConversation?.labels || selected?.labels || []
          const toggleLabel = async (labelName) => {
            const next = convLabels.includes(labelName)
              ? convLabels.filter((l) => l !== labelName)
              : [...convLabels, labelName]
            await api.put(`/messages/conversations/${activeId}/labels`, { labels: next })
            await refreshChat()
          }
          return (
            <aside className="hidden lg:flex w-80 flex-col bg-white dark:bg-gray-900 border-l border-gray-200 dark:border-gray-800 overflow-y-auto p-4 space-y-5 flex-shrink-0">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-900 dark:text-white">El Pedido &amp; Etiquetas</h3>
                <button type="button" onClick={() => setShowOrderPanel(false)} className="text-xs text-gray-400">
                  ✕
                </button>
              </div>
              <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 space-y-2 text-xs">
                <p className="font-bold text-gray-800 dark:text-gray-100">Datos detectados por la IA</p>
                {[
                  ['Producto', lead.productName],
                  ['Nombre', lead.name],
                  ['Teléfono', lead.phone],
                  ['Cédula', lead.cedula],
                  ['Ciudad', lead.city],
                  ['Transportadora', lead.carrier],
                ].map(([label, val]) => (
                  <div key={label} className="flex justify-between gap-2">
                    <span className="text-gray-500">{label}:</span>
                    <span className="font-semibold text-gray-900 dark:text-white text-right">
                      {val || <span className="text-gray-400 font-normal">Pendiente</span>}
                    </span>
                  </div>
                ))}
                {lead.mapsUrl && (
                  <a
                    href={lead.mapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="block pt-1 text-emerald-600 font-semibold underline break-all"
                  >
                    📍 Ver Pin de Google Maps
                  </a>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold text-gray-800 dark:text-gray-100">Etiquetas</p>
                <div className="flex flex-wrap gap-1.5">
                  {customLabels.map((lbl) => {
                    const active = convLabels.includes(lbl.name)
                    return (
                      <button
                        key={lbl._id}
                        type="button"
                        onClick={() => toggleLabel(lbl.name)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                          active ? 'text-white border-transparent' : 'text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-700'
                        }`}
                        style={active ? { backgroundColor: lbl.color || '#16a34a' } : undefined}
                      >
                        {lbl.name}
                      </button>
                    )
                  })}
                </div>
                <div className="flex items-center gap-1.5 pt-2">
                  <input
                    type="color"
                    value={newLabelColor}
                    onChange={(e) => setNewLabelColor(e.target.value)}
                    className="w-7 h-7 rounded border-0 bg-transparent p-0"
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
                      await api.post('/messages/labels', { name: newLabelName.trim(), color: newLabelColor })
                      setNewLabelName('')
                      queryClient.invalidateQueries({ queryKey: ['custom-labels'] })
                    }}
                    className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
              </div>
            </aside>
          )
        })()}
      </div>

      {/* Modal: Configurar WhatsApp Cloud API */}
      {showConfigModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 w-full max-w-lg p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-gray-900 dark:text-white">
                Configurar WhatsApp Business Cloud API
              </h3>
              <button type="button" onClick={() => setShowConfigModal(false)} className="text-gray-400">
                <X size={18} />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Número visible (ej: +58 414-6173478)
                </label>
                <input
                  type="text"
                  value={waForm.whatsappDisplayPhone}
                  onChange={(e) => setWaForm((p) => ({ ...p, whatsappDisplayPhone: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Phone Number ID (Meta Developers)
                </label>
                <input
                  type="text"
                  value={waForm.whatsappPhoneNumberId}
                  onChange={(e) => setWaForm((p) => ({ ...p, whatsappPhoneNumberId: e.target.value }))}
                  placeholder="Ej: 123456789012345"
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-medium text-gray-700 dark:text-gray-300 mb-1">
                  WhatsApp Business Account ID (WABA ID)
                </label>
                <input
                  type="text"
                  value={waForm.whatsappBusinessAccountId}
                  onChange={(e) => setWaForm((p) => ({ ...p, whatsappBusinessAccountId: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Access Token permanente (dejar vacío para mantener el actual)
                </label>
                <input
                  type="password"
                  value={waForm.whatsappAccessToken}
                  onChange={(e) => setWaForm((p) => ({ ...p, whatsappAccessToken: e.target.value }))}
                  placeholder="EAAG..."
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
                />
              </div>
              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={waForm.whatsappAutoReply}
                  onChange={(e) => setWaForm((p) => ({ ...p, whatsappAutoReply: e.target.checked }))}
                  className="h-4 w-4 accent-emerald-600"
                />
                <span className="font-semibold text-gray-800 dark:text-gray-200">
                  Activar respuestas automáticas de la IA en WhatsApp
                </span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="px-4 py-2 text-xs font-semibold rounded-xl text-gray-600 hover:bg-gray-100"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saveWaConfig.isPending}
                onClick={() => saveWaConfig.mutate(waForm)}
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
              >
                {saveWaConfig.isPending ? 'Guardando...' : 'Guardar conexión'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Quick Replies */}
      {showQuickReplies && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 w-full max-w-lg p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">Respuestas rápidas (/)</h3>
              <button type="button" onClick={() => setShowQuickReplies(false)} className="text-gray-400">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {quickReplies.map((qr) => (
                <button
                  key={qr._id}
                  type="button"
                  onClick={() => {
                    const nombre = selected?.userName || 'cliente'
                    const pedido = activeConversation?.metadata?.leadForm?.productName || 'tu pedido'
                    setInputText(
                      qr.text.replace(/\{\{nombre\}\}/gi, nombre).replace(/\{\{pedido\}\}/gi, pedido)
                    )
                    setShowQuickReplies(false)
                  }}
                  className="w-full text-left p-3 rounded-xl border border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800"
                >
                  <p className="text-xs font-bold text-gray-900 dark:text-white">{qr.title}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{qr.text}</p>
                </button>
              ))}
              {quickReplies.length === 0 && (
                <p className="text-xs text-gray-400 text-center py-4">
                  Crea respuestas rápidas desde /messages para usarlas aquí también.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Send Catalog */}
      {showCatalog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 w-full max-w-md p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">Enviar producto / catálogo</h3>
              <button type="button" onClick={() => setShowCatalog(false)} className="text-gray-400">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {catalogData.map((p) => (
                <div
                  key={p._id}
                  className="flex items-center justify-between p-3 rounded-xl border border-gray-200 dark:border-gray-800"
                >
                  <div>
                    <p className="text-xs font-bold text-gray-900 dark:text-white">{p.name}</p>
                    <p className="text-[11px] text-gray-500">${p.price || 0} {p.currency || 'USD'}</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const msg = `📦 *${p.name}*\n${p.description || ''}\n💰 Precio: $${p.price || 0} ${p.currency || 'USD'}${p.link ? `\n🔗 ${p.link}` : ''}`
                      await api.post(`/messages/conversations/${activeId}/reply`, { message: msg })
                      setShowCatalog(false)
                      await refreshChat()
                    }}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                  >
                    Enviar
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
