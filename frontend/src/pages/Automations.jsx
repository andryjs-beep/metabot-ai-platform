import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Workflow,
  Plus,
  Trash2,
  Save,
  CheckCircle,
  Loader2,
  Bot,
  MessageSquare,
  Send,
  MousePointerClick,
  Link as LinkIcon,
  RefreshCw,
  Sparkles,
  ArrowDown,
  Image as ImageIcon,
  AlertCircle,
} from 'lucide-react'
import { api } from '../api/client.js'
import PlatformBadge from '../components/PlatformBadge.jsx'
import ToggleSwitch from '../components/ToggleSwitch.jsx'

const DEMO_POSTS = [
  {
    postId: '17841400008460056',
    platform: 'instagram',
    caption: '✨ Nueva colección Primavera-Verano ya disponible! Comenta "INFO" o "CATÁLOGO" y te lo enviamos al DM 📦',
    thumbnail: 'https://images.unsplash.com/photo-1523381210434-271e8be1f52b?w=400&q=80',
    createdAt: '2026-11-29T15:00:00Z',
  },
  {
    postId: 'post_fb_892',
    platform: 'facebook',
    caption: '🔥 Promo 2x1 en Zapatillas Urbanas por tiempo limitado. Escribe un comentario para recibir los precios.',
    thumbnail: 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=400&q=80',
    createdAt: '2026-11-28T18:30:00Z',
  },
  {
    postId: '17841400009120034',
    platform: 'instagram',
    caption: '🧥 Camperas rompeviento impermeables — Envíos a todo el país. Pregunta por tu talla!',
    thumbnail: 'https://images.unsplash.com/photo-1591047139829-d91aecb6caea?w=400&q=80',
    createdAt: '2026-11-27T12:00:00Z',
  },
]

const normalizeWhatsAppForLink = (value) => {
  let digits = String(value ?? '').replace(/\D/g, '')
  if (digits.startsWith('580') && digits.length === 13) digits = `58${digits.slice(3)}`
  return digits
}

const DEFAULT_FLOW = {
  isActive: true,
  useAI: true,
  triggerType: 'all',
  keywordsText: '',
  commentReplies: [
    '¡Hola! 🙌 Te acabo de enviar toda la info por DM 📩',
    '¡Revisa tus mensajes privados! ✨ Ya te mandé el catálogo.',
    '¡Listo! 💬 Te escribí al DM con los detalles.',
  ],
  dmFlow: {
    enabled: true,
    initialMessage: '¡Hola! 👋 Gracias por comentar nuestra publicación. Toca el botón de abajo para enviarte el catálogo completo:',
    buttonText: 'VER CATÁLOGO',
    whatsappNumber: '',
    followUpMessage: '📦 ¡Aquí tienes nuestro catálogo actualizado! Si tienes alguna duda, pregúntame por aquí.',
    catalogUrl: '',
  },
}

export default function Automations() {
  const queryClient = useQueryClient()
  const [platformFilter, setPlatformFilter] = useState('all')
  const [selectedPost, setSelectedPost] = useState(null)
  const [flow, setFlow] = useState(DEFAULT_FLOW)
  const [saved, setSaved] = useState(false)
  const [bulkModalOpen, setBulkModalOpen] = useState(false)
  const [bulkSelectedKeys, setBulkSelectedKeys] = useState([])
  const [customAdId, setCustomAdId] = useState('')
  const [customAdPlatform, setCustomAdPlatform] = useState('instagram')
  const [extraAdPosts, setExtraAdPosts] = useState([])
  const [bulkSaving, setBulkSaving] = useState(false)
  const [bulkError, setBulkError] = useState('')
  const [adsLoading, setAdsLoading] = useState(false)
  const [adsFeedback, setAdsFeedback] = useState('')
  const [adsReconnectRequired, setAdsReconnectRequired] = useState(false)
  const [defaultSaving, setDefaultSaving] = useState('')
  const [defaultError, setDefaultError] = useState('')
  const [saveError, setSaveError] = useState('')

  const { data: postsResponse, isFetching: postsLoading, refetch: refetchPosts } = useQuery({
    queryKey: ['meta-posts', platformFilter],
    queryFn: () =>
      api.get('/automations/posts', { params: { platform: platformFilter } }).then((r) => r.data),
  })

  const { data: automationsResponse } = useQuery({
    queryKey: ['automations'],
    queryFn: () => api.get('/automations').then((r) => r.data),
  })

  const livePosts = Array.isArray(postsResponse?.data) ? postsResponse.data : []
  const posts = livePosts.filter(
    (p) => platformFilter === 'all' || p.platform === platformFilter
  )

  useEffect(() => {
    if (posts.length > 0 && (!selectedPost || !posts.some((p) => p.postId === selectedPost.postId))) {
      setSelectedPost(posts[0])
    } else if (posts.length === 0 && selectedPost) {
      setSelectedPost(null)
    }
  }, [posts, selectedPost])

  const automationsList = Array.isArray(automationsResponse?.data) ? automationsResponse.data : []
  const defaultFlows = automationsResponse?.defaultFlows || { instagram: '', facebook: '' }
  const activeAutomationsByPlatform = (platform) =>
    automationsList.filter((a) => a.platform === platform && a.isActive !== false)

  const getAutomationForPost = (post) => {
    if (!post) return null
    return automationsList.find(
      (a) => a.platform === post.platform && a.postId === post.postId
    )
  }

  useEffect(() => {
    if (!selectedPost) return
    setSaveError('')
    const existing = getAutomationForPost(selectedPost)
    if (existing) {
      setFlow({
        isActive: existing.isActive ?? true,
        useAI: existing.useAI ?? true,
        triggerType: existing.triggerType || 'all',
        keywordsText: (existing.keywords || []).join(', '),
        commentReplies: existing.commentReplies?.length
          ? existing.commentReplies
          : [''],
        dmFlow: {
          enabled: existing.dmFlow?.enabled ?? true,
          initialMessage: existing.dmFlow?.initialMessage || DEFAULT_FLOW.dmFlow.initialMessage,
          buttonText: (existing.dmFlow?.buttonText || DEFAULT_FLOW.dmFlow.buttonText).slice(0, 20),
          whatsappNumber: existing.dmFlow?.whatsappNumber || '',
          followUpMessage: existing.dmFlow?.followUpMessage || DEFAULT_FLOW.dmFlow.followUpMessage,
          catalogUrl: existing.dmFlow?.catalogUrl || '',
        },
      })
    } else {
      setFlow(DEFAULT_FLOW)
    }
  }, [selectedPost?.postId, selectedPost?.platform, automationsResponse])

  const saveDefaultFlow = async (platform, automationId) => {
    setDefaultSaving(platform)
    setDefaultError('')
    try {
      await api.put('/automations/default-flow', { platform, automationId })
      await queryClient.invalidateQueries({ queryKey: ['automations'] })
    } catch (err) {
      setDefaultError(
        err?.response?.data?.error ||
          err?.response?.data?.errors?.[0]?.msg ||
          'No se pudo guardar el flujo predeterminado.'
      )
    } finally {
      setDefaultSaving('')
    }
  }

  const handleReconnectMeta = async () => {
    setAdsFeedback('')
    try {
      const res = await api.get('/auth/meta/login', { params: { rerequest: 1 } })
      const authUrl = res.data?.data?.authUrl
      if (!authUrl) throw new Error('No se recibió la URL de conexión de Meta.')
      window.location.href = authUrl
    } catch (err) {
      setAdsFeedback(
        err?.response?.data?.error || 'No se pudo iniciar la reconexión con Meta.'
      )
    }
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        platform: selectedPost.platform,
        postId: selectedPost.postId,
        postCaption: selectedPost.caption,
        postThumbnail: selectedPost.thumbnail,
        postPermalink: selectedPost.permalink || null,
        isActive: flow.isActive,
        useAI: flow.useAI,
        triggerType: flow.triggerType,
        keywords: flow.keywordsText
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
        commentReplies: flow.commentReplies
          .map((r) => r.trim())
          .filter(Boolean)
          .slice(0, 10),
        dmFlow: flow.dmFlow,
      }
      return api.post('/automations', payload)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['automations'] })
      setSaveError('')
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    },
    onError: (err) => {
      const apiError =
        err?.response?.data?.error ||
        err?.response?.data?.errors?.[0]?.msg ||
        err?.message ||
        'No se pudo guardar el flujo.'
      setSaveError(apiError)
      setSaved(false)
    },
  })

  const updateReply = (idx, value) => {
    setFlow((prev) => {
      const next = [...prev.commentReplies]
      next[idx] = value
      return { ...prev, commentReplies: next }
    })
  }

  const addReply = () => {
    if (flow.commentReplies.length >= 10) return
    setFlow((prev) => ({
      ...prev,
      commentReplies: [...prev.commentReplies, ''],
    }))
  }

  const removeReply = (idx) => {
    setFlow((prev) => ({
      ...prev,
      commentReplies: prev.commentReplies.filter((_, i) => i !== idx),
    }))
  }

  const setDmField = (field, value) => {
    setFlow((prev) => ({
      ...prev,
      dmFlow: { ...prev.dmFlow, [field]: value },
    }))
  }

  return (
    <div className="flex flex-col lg:flex-row h-full min-h-0 overflow-y-auto lg:overflow-hidden">
      {/* Left Panel: Posts Selector (compact width for more editor space) */}
      <div className="w-full lg:w-64 xl:w-72 flex-shrink-0 border-b lg:border-b-0 lg:border-r border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 flex flex-col max-h-72 lg:max-h-none min-h-0">
        <div className="p-4 border-b border-gray-100 dark:border-gray-800 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Workflow size={18} className="text-purple-500" />
              <h2 className="text-base font-bold text-gray-900 dark:text-white">
                Publicaciones
              </h2>
            </div>
            <button
              onClick={() => refetchPosts()}
              disabled={postsLoading}
              title="Actualizar desde Meta"
              className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-500 hover:text-purple-500 hover:border-purple-300 transition-colors"
            >
              <RefreshCw size={14} className={postsLoading ? 'animate-spin' : ''} />
            </button>
          </div>

          <div className="flex gap-1 bg-gray-100 dark:bg-gray-800 p-1 rounded-xl">
            {['all', 'instagram', 'facebook'].map((p) => (
              <button
                key={p}
                onClick={() => setPlatformFilter(p)}
                className={`flex-1 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors ${
                  platformFilter === p
                    ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                    : 'text-gray-500 dark:text-gray-400'
                }`}
              >
                {p === 'all' ? 'Todas' : p}
              </button>
            ))}
          </div>

          {postsLoading && (
            <p className="text-xs text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-900/20 px-2.5 py-1.5 rounded-lg">
              Cargando publicaciones desde Meta...
            </p>
          )}
          {!postsLoading && !postsResponse?.data?.length && (
            <div className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-2.5 py-1.5 rounded-lg space-y-1">
              <p>Sin publicaciones todavía. Conecta tu cuenta en Settings o publica un post para verlo aquí.</p>
              {postsResponse?.warnings?.length > 0 && (
                <p className="text-[11px] opacity-85">{postsResponse.warnings.join(' | ')}</p>
              )}
            </div>
          )}
        </div>

        <ul className="flex-1 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-800">
          {posts.map((post) => {
            const isSelected =
              selectedPost?.postId === post.postId &&
              selectedPost?.platform === post.platform
            const configured = getAutomationForPost(post)
            return (
              <li key={`${post.platform}-${post.postId}`}>
                <button
                  onClick={() => setSelectedPost(post)}
                  className={`w-full flex gap-3 p-3.5 text-left transition-colors ${
                    isSelected
                      ? 'bg-purple-50 dark:bg-purple-900/20 border-l-4 border-purple-500'
                      : 'hover:bg-gray-50 dark:hover:bg-gray-800/60'
                  }`}
                >
                  <div className="w-14 h-14 rounded-xl overflow-hidden bg-gray-100 dark:bg-gray-800 flex-shrink-0">
                    {post.thumbnail ? (
                      <img
                        src={post.thumbnail}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-gray-400">
                        <ImageIcon size={20} />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <PlatformBadge platform={post.platform} size="xs" />
                      {configured ? (
                        <span
                          className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                            configured.isActive
                              ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                              : 'bg-gray-100 text-gray-500 dark:bg-gray-800'
                          }`}
                        >
                          {configured.isActive ? 'Activa' : 'Pausada'}
                        </span>
                      ) : (
                        <span className="text-xs text-gray-400">Sin flujo</span>
                      )}
                    </div>
                    <p className="text-xs text-gray-700 dark:text-gray-300 line-clamp-2">
                      {post.caption}
                    </p>
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      {/* Right Panel: ManyChat Flow Builder */}
      <div className="flex-1 min-w-0 min-h-0 lg:overflow-y-auto bg-gray-50 dark:bg-gray-950 p-4 sm:p-5 lg:p-6">
        <div className="max-w-6xl mx-auto mb-6">
          <div className="bg-white dark:bg-gray-900 p-4 sm:p-5 rounded-2xl border border-purple-100 dark:border-purple-900/60 shadow-sm space-y-3">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-purple-50 dark:bg-purple-900/30 text-purple-600 dark:text-purple-300 shrink-0">
                <Workflow size={18} />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                  Flujo predeterminado para anuncios y publicaciones sin flujo
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Si un comentario llega desde un anuncio, una publicación oculta o un post sin
                  flujo propio, MetaBot usará este flujo. Si la cuenta tiene un solo flujo activo,
                  se usa automáticamente.
                </p>
              </div>
            </div>
            {defaultError && (
              <div className="flex items-start gap-2.5 p-2.5 rounded-xl text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200">
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
                <span>{defaultError}</span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {['instagram', 'facebook'].map((platform) => {
                const platformFlows = automationsList.filter((a) => a.platform === platform)
                const activeFlows = platformFlows.filter((a) => a.isActive !== false)
                const selectedId = defaultFlows[platform] || ''
                const selectedFlow = platformFlows.find(
                  (a) => String(a._id) === String(selectedId)
                )
                const selectedIsActive = Boolean(selectedFlow && selectedFlow.isActive !== false)
                const needsChoice = !selectedId && activeFlows.length > 1
                const autoSingle = !selectedId && activeFlows.length === 1
                return (
                  <div
                    key={platform}
                    className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <PlatformBadge platform={platform} size="xs" />
                      {defaultSaving === platform && (
                        <Loader2 size={13} className="animate-spin text-purple-500" />
                      )}
                    </div>
                    <select
                      value={selectedId}
                      onChange={(e) => saveDefaultFlow(platform, e.target.value)}
                      disabled={defaultSaving === platform}
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-white disabled:opacity-60"
                    >
                      <option value="">Automático (usar el único flujo activo)</option>
                      {platformFlows.map((a) => (
                        <option key={a._id} value={a._id}>
                          {a.isActive !== false ? 'Activo' : 'Pausado'} ·{' '}
                          {String(a.postCaption || a.postId || 'Flujo').slice(0, 70)}
                        </option>
                      ))}
                    </select>
                    <p
                      className={`text-[11px] ${
                        needsChoice || (selectedId && !selectedIsActive)
                          ? 'text-amber-600 dark:text-amber-400 font-medium'
                          : 'text-gray-500 dark:text-gray-400'
                      }`}
                    >
                      {selectedId && !selectedIsActive
                        ? 'El flujo elegido está pausado o ya no existe. Actívalo o elige otro.'
                        : needsChoice
                          ? `Hay ${activeFlows.length} flujos activos. Elige cuál debe responder anuncios y publicaciones sin flujo propio.`
                          : autoSingle
                            ? `Se usará automáticamente: ${String(
                                activeFlows[0].postCaption || activeFlows[0].postId
                              ).slice(0, 70)}`
                            : activeFlows.length === 0
                              ? 'No hay flujos activos. Crea y activa uno para usarlo como predeterminado.'
                              : 'Se usará el único flujo activo si existe o el que elijas aquí.'}
                    </p>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
        {selectedPost ? (
          <div className="max-w-6xl mx-auto space-y-6">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-gray-900 p-5 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {selectedPost.thumbnail && (
                  <img
                    src={selectedPost.thumbnail}
                    alt=""
                    className="w-12 h-12 rounded-xl object-cover flex-shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <PlatformBadge platform={selectedPost.platform} />
                    <span className="text-xs text-gray-400 font-mono truncate">
                      ID: {selectedPost.postId}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-gray-900 dark:text-white truncate mt-1">
                    {selectedPost.caption}
                  </p>
                </div>
              </div>

              <button
                onClick={() => {
                  setSaveError('')
                  saveMutation.mutate()
                }}
                disabled={saveMutation.isPending}
                className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all shadow-sm ${
                  saved
                    ? 'bg-green-500 text-white'
                    : 'bg-purple-500 hover:bg-purple-600 text-white disabled:opacity-50'
                }`}
              >
                {saveMutation.isPending ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : saved ? (
                  <CheckCircle size={16} />
                ) : (
                  <Save size={16} />
                )}
                {saved ? '¡Flujo Guardado!' : 'Guardar Flujo'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const currentKey = `${selectedPost.platform}:${selectedPost.postId}`
                  setBulkSelectedKeys([currentKey])
                  setBulkError('')
                  setBulkModalOpen(true)
                }}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/50 transition-all"
              >
                Aplicar a varios posts
              </button>
            </div>

            {saveError && (
              <div className="flex items-start gap-2.5 p-3 rounded-xl text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200">
                <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
                <span>{saveError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              {/* Builder Column */}
              <div className="xl:col-span-2 space-y-5">
                {/* Master Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-white dark:bg-gray-900 p-4 rounded-2xl border border-gray-100 dark:border-gray-800 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-semibold text-gray-900 dark:text-white">
                        Automatización Activa
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Ejecutar este flujo al comentar
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={flow.isActive}
                      onChange={(v) => setFlow((f) => ({ ...f, isActive: v }))}
                    />
                  </div>

                  <div className="bg-white dark:bg-gray-900 p-4 rounded-2xl border border-gray-100 dark:border-gray-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Bot size={18} className="text-purple-500 flex-shrink-0" />
                      <div>
                        <p className="text-sm font-semibold text-gray-900 dark:text-white">
                          IA en esta publicación
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          {flow.useAI
                            ? 'Si no hay respuestas fijas, la IA responde el comentario'
                            : 'Solo respuestas fijas, sin IA'}
                        </p>
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={flow.useAI}
                      onChange={(v) => setFlow((f) => ({ ...f, useAI: v }))}
                    />
                  </div>
                </div>

                {/* Trigger */}
                <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl border border-gray-100 dark:border-gray-800 space-y-3">
                  <div className="flex items-center gap-2">
                    <Sparkles size={16} className="text-amber-500" />
                    <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                      1. Disparador (Cuando alguien comenta)
                    </h3>
                  </div>

                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => setFlow((f) => ({ ...f, triggerType: 'all' }))}
                      className={`flex-1 py-2 px-3 rounded-xl border text-xs font-semibold transition-all ${
                        flow.triggerType === 'all'
                          ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-300'
                          : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400'
                      }`}
                    >
                      Cualquier comentario
                    </button>
                    <button
                      type="button"
                      onClick={() => setFlow((f) => ({ ...f, triggerType: 'keywords' }))}
                      className={`flex-1 py-2 px-3 rounded-xl border text-xs font-semibold transition-all ${
                        flow.triggerType === 'keywords'
                          ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-300'
                          : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400'
                      }`}
                    >
                      Palabras clave específicas
                    </button>
                  </div>

                  {flow.triggerType === 'keywords' && (
                    <div className="space-y-1">
                      <input
                        value={flow.keywordsText}
                        onChange={(e) => setFlow((f) => ({ ...f, keywordsText: e.target.value }))}
                        placeholder="Ej: info, precio, catalogo, quiero (separadas por coma)"
                        className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                      />
                      <p className="text-[11px] text-gray-500 dark:text-gray-400">
                        No importan mayúsculas, acentos ni letras repetidas (ej. “Preciioooo”
                        coincide con “precio”). Si el comentario no coincide con ninguna palabra
                        clave, este flujo no se ejecuta.
                      </p>
                    </div>
                  )}
                </div>

                {/* Comment Replies (up to 10) */}
                <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl border border-gray-100 dark:border-gray-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <MessageSquare size={16} className="text-blue-500" />
                      <div>
                        <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                          2. Respuestas públicas al comentario ({flow.commentReplies.length}/10)
                        </h3>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          Se rotan automáticamente entre sí para evitar bloqueos por spam de Meta.
                          Si las dejas vacías y la IA de la publicación está activa, la IA
                          responderá el comentario como respaldo.
                        </p>
                      </div>
                    </div>

                    {flow.commentReplies.length < 10 && (
                      <button
                        type="button"
                        onClick={addReply}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 text-xs font-semibold hover:bg-blue-100 transition-colors"
                      >
                        <Plus size={14} />
                        Agregar ({flow.commentReplies.length}/10)
                      </button>
                    )}
                  </div>

                  <div className="space-y-2">
                    {flow.commentReplies.map((reply, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="w-6 text-xs font-bold text-gray-400 text-center">
                          #{idx + 1}
                        </span>
                        <input
                          value={reply}
                          onChange={(e) => updateReply(idx, e.target.value)}
                          placeholder={`Variación ${idx + 1} de respuesta al comentario...`}
                          className="flex-1 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                        />
                        {flow.commentReplies.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeReply(idx)}
                            className="p-2 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* DM Flow */}
                <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl border border-gray-100 dark:border-gray-800 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Send size={16} className="text-purple-500" />
                      <div>
                        <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                          3. Flujo de Mensaje Directo (DM)
                        </h3>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          Se envía automáticamente al DM tras responder el comentario.
                        </p>
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={flow.dmFlow.enabled}
                      onChange={(v) => setDmField('enabled', v)}
                    />
                  </div>

                  {flow.dmFlow.enabled && (
                    <div className="space-y-4 pt-2 border-t border-gray-100 dark:border-gray-800">
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                          Primer mensaje al DM
                        </label>
                        <textarea
                          rows={3}
                          value={flow.dmFlow.initialMessage}
                          onChange={(e) => setDmField('initialMessage', e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm text-gray-900 dark:text-white resize-none focus:outline-none focus:ring-2 focus:ring-purple-500"
                        />
                      </div>

                      <div>
                        <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                          <MousePointerClick size={13} className="text-purple-500" />
                          Texto del botón interactivo
                        </label>
                        <input
                          value={flow.dmFlow.buttonText}
                          onChange={(e) => setDmField('buttonText', e.target.value.slice(0, 20))}
                          maxLength={20}
                          placeholder="VER CATÁLOGO"
                          className="w-full px-3 py-2 rounded-xl border border-purple-200 dark:border-purple-800 bg-purple-50/40 dark:bg-purple-900/10 text-sm font-medium text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                        />
                        <p
                          className={`mt-1 text-[11px] ${
                            (flow.dmFlow.buttonText || '').length > 20
                              ? 'text-red-500'
                              : 'text-gray-400'
                          }`}
                        >
                          Meta permite máximo 20 caracteres ({(flow.dmFlow.buttonText || '').length}/20).
                        </p>
                      </div>

                      <div className="flex justify-center">
                        <ArrowDown size={18} className="text-purple-400" />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                          Número de WhatsApp (incluye código de país)
                        </label>
                        <input
                          type="tel"
                          inputMode="tel"
                          value={flow.dmFlow.whatsappNumber || ''}
                          onChange={(e) => setDmField('whatsappNumber', e.target.value)}
                          placeholder="+58 412 1234567"
                          className="w-full px-3 py-2 rounded-xl border border-green-200 dark:border-green-800 bg-green-50/40 dark:bg-green-900/10 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-green-500"
                        />
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                          Al tocar el botón, el segundo DM mostrará el número y un enlace directo wa.me para abrir WhatsApp.
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                          Segundo mensaje (cuando la persona presiona el botón)
                        </label>
                        <textarea
                          rows={2}
                          value={flow.dmFlow.followUpMessage}
                          onChange={(e) => setDmField('followUpMessage', e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm text-gray-900 dark:text-white resize-none focus:outline-none focus:ring-2 focus:ring-purple-500"
                        />
                      </div>

                      <div>
                        <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                          <LinkIcon size={13} className="text-green-500" />
                          Link del Catálogo / Producto
                        </label>
                        <input
                          type="url"
                          value={flow.dmFlow.catalogUrl}
                          onChange={(e) => setDmField('catalogUrl', e.target.value)}
                          placeholder="https://mitienda.com/catalogo"
                          className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Live Preview Column */}
              <div className="space-y-4">
                <div className="bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 shadow-sm overflow-hidden sticky top-6">
                  <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50 flex items-center justify-between">
                    <span className="text-xs font-bold text-gray-700 dark:text-gray-200">
                      📱 Vista previa del flujo
                    </span>
                    <PlatformBadge platform={selectedPost.platform} size="xs" />
                  </div>

                  <div className="p-4 space-y-3 text-xs bg-gray-50/50 dark:bg-gray-950/50">
                    {/* Step 1: Comment */}
                    <div className="bg-white dark:bg-gray-900 p-3 rounded-xl border border-gray-100 dark:border-gray-800 space-y-1.5">
                      <p className="text-[11px] font-semibold text-gray-400 uppercase">
                        Comentario en el post
                      </p>
                      <p className="text-gray-700 dark:text-gray-300">
                        <strong className="text-gray-900 dark:text-white">@cliente:</strong>{' '}
                        {flow.triggerType === 'keywords' && flow.keywordsText
                          ? flow.keywordsText.split(',')[0].trim()
                          : '¡Me interesa! ¿Precio?'}
                      </p>
                      {flow.commentReplies[0] && (
                        <p className="text-purple-600 dark:text-purple-400 pl-3 border-l-2 border-purple-400">
                          <strong>Tu Bot:</strong> {flow.commentReplies[0]}
                        </p>
                      )}
                    </div>

                    {/* Step 2: DM 1 + Button */}
                    {flow.dmFlow.enabled && (
                      <>
                        <div className="flex justify-center">
                          <ArrowDown size={14} className="text-gray-400" />
                        </div>

                        <div className="bg-purple-500 text-white p-3 rounded-2xl rounded-bl-sm space-y-2 shadow-sm">
                          <p className="whitespace-pre-wrap leading-relaxed">
                            {flow.dmFlow.initialMessage}
                          </p>
                          {flow.dmFlow.buttonText && (
                            <div className="bg-white text-purple-600 font-bold text-center py-2 px-3 rounded-xl shadow-sm">
                              {flow.dmFlow.buttonText}
                            </div>
                          )}
                        </div>

                        <div className="flex justify-end">
                          <span className="bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-300 px-3 py-1.5 rounded-xl">
                            👆 Cliente hace clic en el botón
                          </span>
                        </div>

                        <div className="bg-purple-500 text-white p-3 rounded-2xl rounded-bl-sm space-y-1 shadow-sm">
                          <p className="whitespace-pre-wrap leading-relaxed">
                            {flow.dmFlow.followUpMessage}
                          </p>
                          {flow.dmFlow.whatsappNumber && (
                            <p className="underline text-purple-100 break-all">
                              WhatsApp: {flow.dmFlow.whatsappNumber} · https://wa.me/{normalizeWhatsAppForLink(flow.dmFlow.whatsappNumber)}
                            </p>
                          )}
                          {flow.dmFlow.catalogUrl && (
                            <p className="underline text-purple-100 break-all">
                              🔗 {flow.dmFlow.catalogUrl}
                            </p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* Modal: Aplicar flujo a múltiples publicaciones / anuncios */}
      {bulkModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 w-full max-w-2xl max-h-[85vh] flex flex-col shadow-xl">
            <div className="p-5 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-gray-900 dark:text-white">
                  Aplicar este flujo a múltiples publicaciones
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Marca los posts de Instagram/Facebook o agrega el ID de un anuncio activo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkModalOpen(false)}
                className="text-sm text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 px-2 py-1"
              >
                ✕
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {/* Agregar ID de anuncio / dark post o importar desde Meta Ads */}
              <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    Anuncios activos de Meta Ads o ID de publicación:
                  </p>
                  <button
                    type="button"
                    disabled={adsLoading}
                    onClick={async () => {
                      setAdsLoading(true)
                      setAdsFeedback('')
                      setAdsReconnectRequired(false)
                      try {
                        const res = await api.get('/automations/ads')
                        const imported = Array.isArray(res.data?.data) ? res.data.data : []
                        const warnings = Array.isArray(res.data?.warnings)
                          ? res.data.warnings.filter(Boolean)
                          : []
                        setAdsReconnectRequired(Boolean(res.data?.reconnectRequired))
                        if (imported.length === 0) {
                          const detail = warnings.length ? ` ${warnings.join(' ')}` : ''
                          setAdsFeedback(
                            `No se encontraron anuncios activos para la Fanpage/Instagram conectada en esta cuenta.${detail}`
                          )
                        } else {
                          setExtraAdPosts((prev) => {
                            const existingKeys = new Set(prev.map((x) => `${x.platform}:${x.postId || x.id}`))
                            const news = imported.filter((x) => !existingKeys.has(`${x.platform}:${x.postId}`))
                            return [...news, ...prev]
                          })
                          const detail = warnings.length ? ` Avisos: ${warnings.join(' ')}` : ''
                          setAdsFeedback(`Se importaron ${imported.length} anuncio(s) activo(s).${detail}`)
                        }
                      } catch (err) {
                        const message =
                          err?.response?.data?.error || 'Error al importar anuncios activos de Meta.'
                        setAdsReconnectRequired(
                          Boolean(err?.response?.data?.reconnectRequired) ||
                            /access token|sesión|session|reconectar|ads_read|inválid/i.test(message)
                        )
                        setAdsFeedback(message)
                      } finally {
                        setAdsLoading(false)
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                  >
                    {adsLoading && <Loader2 size={13} className="animate-spin" />}
                    Importar Anuncios Activos
                  </button>
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Solo se muestran anuncios de la Fanpage/Instagram conectada en esta cuenta. Los
                  anuncios ocultos o publicaciones sin flujo propio usan el flujo predeterminado de
                  la cuenta.
                </p>
                {adsFeedback && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                    {adsFeedback}
                  </p>
                )}
                {adsReconnectRequired && (
                  <button
                    type="button"
                    onClick={handleReconnectMeta}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-700 text-white"
                  >
                    <RefreshCw size={13} />
                    Reconectar Meta para renovar el token
                  </button>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={customAdPlatform}
                    onChange={(e) => setCustomAdPlatform(e.target.value)}
                    className="px-3 py-2 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-white"
                  >
                    <option value="instagram">Instagram</option>
                    <option value="facebook">Facebook</option>
                  </select>
                  <input
                    type="text"
                    value={customAdId}
                    onChange={(e) => setCustomAdId(e.target.value)}
                    placeholder="ID de la publicación (no del anuncio)"
                    className="flex-1 min-w-[180px] px-3 py-2 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cleanId = customAdId.trim()
                      if (!cleanId) return
                      const key = `${customAdPlatform}:${cleanId}`
                      if (!extraAdPosts.some((p) => `${p.platform}:${p.postId || p.id}` === key)) {
                        setExtraAdPosts((prev) => [
                          ...prev,
                          {
                            postId: cleanId,
                            platform: customAdPlatform,
                            title: `Anuncio / Post ID: ${cleanId}`,
                            thumbnail: null,
                          },
                        ])
                      }
                      if (!bulkSelectedKeys.includes(key)) {
                        setBulkSelectedKeys((prev) => [...prev, key])
                      }
                      setCustomAdId('')
                    }}
                    className="px-3 py-2 text-xs font-semibold rounded-lg bg-purple-600 text-white hover:bg-purple-700"
                  >
                    + Agregar ID
                  </button>
                </div>
              </div>

              {/* Acciones rápidas */}
              <div className="flex items-center justify-between text-xs">
                <span className="text-gray-500 dark:text-gray-400">
                  Seleccionadas: <strong>{bulkSelectedKeys.length}</strong>
                </span>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setBulkSelectedKeys(
                        [...livePosts, ...extraAdPosts].map((p) => `${p.platform}:${p.postId || p.id}`)
                      )
                    }
                    className="text-purple-600 dark:text-purple-400 hover:underline font-medium"
                  >
                    Seleccionar todas
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkSelectedKeys([])}
                    className="text-gray-500 hover:underline"
                  >
                    Limpiar
                  </button>
                </div>
              </div>

              {/* Lista de publicaciones */}
              <div className="space-y-2">
                {[...extraAdPosts, ...livePosts].map((p) => {
                  const pid = p.postId || p.id
                  const key = `${p.platform}:${pid}`
                  const checked = bulkSelectedKeys.includes(key)
                  return (
                    <label
                      key={key}
                      className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                        checked
                          ? 'border-purple-400 bg-purple-50/60 dark:bg-purple-950/30 dark:border-purple-700'
                          : 'border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/40'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setBulkSelectedKeys((prev) =>
                            prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
                          )
                        }
                        className="h-4 w-4 accent-purple-600 rounded"
                      />
                      {p.thumbnail || p.imageUrl ? (
                        <img
                          src={p.thumbnail || p.imageUrl}
                          alt=""
                          className="w-10 h-10 rounded-lg object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-xs font-bold text-gray-500 shrink-0">
                          {p.platform === 'instagram' ? 'IG' : 'FB'}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <span
                          className={`inline-block text-[10px] font-bold uppercase px-2 py-0.5 rounded-full mr-2 ${
                            p.platform === 'instagram'
                              ? 'bg-pink-100 text-pink-700 dark:bg-pink-900/40 dark:text-pink-300'
                              : 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                          }`}
                        >
                          {p.platform}
                        </span>
                        <p className="text-xs text-gray-800 dark:text-gray-200 truncate mt-0.5">
                          {p.title || p.caption || `(Publicación ${pid})`}
                        </p>
                      </div>
                    </label>
                  )
                })}
              </div>
            </div>

            {bulkError && (
              <div className="mx-4 mb-3 flex items-start gap-2.5 p-3 rounded-xl text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200">
                <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
                <span>{bulkError}</span>
              </div>
            )}

            <div className="p-4 border-t border-gray-100 dark:border-gray-800 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setBulkModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={bulkSaving || bulkSelectedKeys.length === 0}
                onClick={async () => {
                  setBulkSaving(true)
                  setBulkError('')
                  try {
                    const allCandidates = [...extraAdPosts, ...livePosts]
                    const targetPosts = bulkSelectedKeys
                      .map((key) => {
                        const found = allCandidates.find((p) => `${p.platform}:${p.postId || p.id}` === key)
                        if (!found) return null
                        const pid = found.postId || found.id
                        return {
                          postId: pid,
                          platform: found.platform,
                          postCaption: found.caption || found.title || `Post ${pid}`,
                          postThumbnail: found.thumbnail || found.imageUrl || null,
                          postPermalink: found.permalink || null,
                        }
                      })
                      .filter(Boolean)

                    await api.post('/automations/bulk-apply', { posts: targetPosts, flow })
                    await queryClient.invalidateQueries({ queryKey: ['automations'] })
                    setBulkModalOpen(false)
                    setSaved(true)
                    setTimeout(() => setSaved(false), 3000)
                  } catch (err) {
                    setBulkError(
                      err?.response?.data?.error ||
                        err?.response?.data?.errors?.[0]?.msg ||
                        err?.message ||
                        'No se pudo aplicar el flujo a las publicaciones.'
                    )
                  } finally {
                    setBulkSaving(false)
                  }
                }}
                className="flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-xl bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50"
              >
                {bulkSaving && <Loader2 size={15} className="animate-spin" />}
                Aplicar a {bulkSelectedKeys.length} publicaciones
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
