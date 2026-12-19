import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Save,
  Loader2,
  CheckCircle,
  Copy,
  RefreshCw,
  Key,
  BookOpen,
  ExternalLink,
  AlertCircle,
  Unlink,
  Facebook,
  Instagram,
  Stethoscope,
} from 'lucide-react'
import { api } from '../api/client.js'
import { useAuth } from '../context/AuthContext.jsx'
import ToggleSwitch from '../components/ToggleSwitch.jsx'

const DEMO_CONFIG = {
  systemPrompt:
    'Eres un asistente de ventas amable y profesional. Responde de forma clara y concisa. Usa únicamente la información de este negocio y su catálogo. No inventes productos, precios, disponibilidad, políticas ni condiciones; si falta un dato, pregunta o indica que lo confirmarás.',
  aiModel: 'gemini',
  geminiModel: 'gemini-3.5-flash-lite',
  openaiModel: 'gpt-4o-mini',
  aiAgentName: '',
  aiTone: 'cercano',
  aiTreatment: 'tu',
  aiResponseLength: 'corto',
  aiUseEmojis: 'pocos',
  aiDataCollectionStyle: 'gradual',
  adMappings: [],
  faqRules: [],
  geminiApiKey: '',
  openaiApiKey: '',
  language: 'es',
  businessName: 'Mi Tienda Online',
  businessInfo:
    'Tienda de ropa y calzado. Envíos a todo el país. Medios de pago: efectivo, tarjeta, transferencia.',
  exchangeRateBs: 0,
  autoReplyComments: true,
  autoReplyDMs: true,
  replyDelayValue: 0,
  replyDelayUnit: 'seconds',
  remarketingEnabled: false,
  remarketingDelayHours: 2,
  remarketingMessage:
    '¡Hola! 👋 ¿Pudiste ver nuestro catálogo? Si tienes alguna duda con tallas, precios o envíos, escríbenos por aquí y con gusto te ayudamos.',
  metaAppId: '',
  metaAppSecret: '',
  verifyToken: 'mbtoken_' + Math.random().toString(36).substring(2, 10),
  pageAccessToken: '',
  instagramAccountId: '',
}

const GEMINI_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', badge: 'Más económico · Gratis (Tier gratuito)', price: '~$0.10 / 1M tokens' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', badge: 'Balanceado · Tier gratuito', price: '~$0.30 / 1M tokens' },
  { id: 'gemini-3.5-pro', label: 'Gemini 3.5 Pro', badge: 'Máxima capacidad', price: '~$1.25 / 1M tokens' },
]

const OPENAI_MODELS = [
  { id: 'gpt-4o-mini', label: 'GPT-4o mini', badge: 'Más económico', price: '~$0.15 / 1M tokens' },
  { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', badge: 'Balanceado', price: '~$0.40 / 1M tokens' },
  { id: 'gpt-4o', label: 'GPT-4o', badge: 'Máxima capacidad', price: '~$2.50 / 1M tokens' },
]

function Section({ icon, title, children }) {
  return (
    <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm overflow-hidden">
      <div className="flex items-center gap-3 px-6 py-4 border-b border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50">
        <span className="text-lg">{icon}</span>
        <h2 className="font-semibold text-gray-900 dark:text-white">{title}</h2>
      </div>
      <div className="p-6">{children}</div>
    </div>
  )
}

function Field({ label, hint, children }) {
  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">{label}</label>
      {hint && <p className="text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
      {children}
    </div>
  )
}

function DiagItem({ ok, label, value }) {
  return (
    <div className="flex items-start gap-2 p-2 rounded-lg bg-gray-50 dark:bg-gray-800/60">
      {ok ? (
        <CheckCircle size={14} className="text-green-500 mt-0.5 flex-shrink-0" />
      ) : (
        <AlertCircle size={14} className="text-red-500 mt-0.5 flex-shrink-0" />
      )}
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400 font-semibold">
          {label}
        </p>
        <p className="text-gray-800 dark:text-gray-200 break-words">{value}</p>
      </div>
    </div>
  )
}

export default function Settings() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const [activeTab, setActiveTab] = useState('meta')
  const [simMessages, setSimMessages] = useState([])
  const [simInput, setSimInput] = useState('')
  const [simLeadForm, setSimLeadForm] = useState({})
  const [simLoading, setSimLoading] = useState(false)
  const [simError, setSimError] = useState('')
  const [saved, setSaved] = useState(false)
  const [form, setForm] = useState(DEMO_CONFIG)
  const [copied, setCopied] = useState(false)
  const [copiedOAuth, setCopiedOAuth] = useState(false)
  const [metaNotice, setMetaNotice] = useState(null)
  const [connectingMeta, setConnectingMeta] = useState(false)
  const [showAdvancedMeta, setShowAdvancedMeta] = useState(false)
  const [diagnostic, setDiagnostic] = useState(null)
  const [diagnosing, setDiagnosing] = useState(false)

  const { data: config, isLoading } = useQuery({
    queryKey: ['config'],
    queryFn: () => api.get('/config').then((r) => r.data?.data ?? r.data),
    placeholderData: DEMO_CONFIG,
  })

  const { data: metaConfig } = useQuery({
    queryKey: ['meta-config'],
    queryFn: () => api.get('/auth/meta-config').then((r) => r.data?.data ?? r.data),
  })

  useEffect(() => {
    if (config) setForm((f) => ({ ...f, ...config }))
  }, [config])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const connected = params.get('meta_connected')
    const metaErr = params.get('meta_error')
    const pagesCount = params.get('pages')

    if (connected === '1') {
      setMetaNotice({
        type: 'success',
        text:
          pagesCount && Number(pagesCount) > 1
            ? `¡Conectado! Se encontraron ${pagesCount} Fanpages. Puedes elegir la página activa abajo.`
            : '¡Fanpage e Instagram conectados correctamente!',
      })
      queryClient.invalidateQueries({ queryKey: ['meta-config'] })
      window.history.replaceState({}, '', window.location.pathname)
    } else if (metaErr) {
      setMetaNotice({ type: 'error', text: metaErr })
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [queryClient])

  useEffect(() => {
    if (metaConfig) {
      setForm((f) => ({
        ...f,
        metaAppId: metaConfig.appId?.value || f.metaAppId,
        instagramAccountId: metaConfig.instagramAccountId?.value || f.instagramAccountId,
      }))
    }
  }, [metaConfig])

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const saveConfig = useMutation({
    mutationFn: async (data) => {
      await api.put('/config', {
        systemPrompt: data.systemPrompt,
        aiModel: data.aiModel,
        geminiModel: data.geminiModel || 'gemini-3.5-flash-lite',
        openaiModel: data.openaiModel || 'gpt-4o-mini',
        ...(data.geminiApiKey?.trim() ? { geminiApiKey: data.geminiApiKey.trim() } : {}),
        ...(data.openaiApiKey?.trim() ? { openaiApiKey: data.openaiApiKey.trim() } : {}),
        autoReplyComments: Boolean(data.autoReplyComments),
        autoReplyDMs: Boolean(data.autoReplyDMs),
        replyDelayValue: Number(data.replyDelayValue) || 0,
        replyDelayUnit: data.replyDelayUnit || 'seconds',
        remarketingEnabled: Boolean(data.remarketingEnabled),
        remarketingDelayHours: Number(data.remarketingDelayHours) || 2,
        remarketingMessage: data.remarketingMessage ?? '',
        language: data.language,
        aiAgentName: data.aiAgentName || '',
        aiTone: data.aiTone || 'cercano',
        aiTreatment: data.aiTreatment || 'tu',
        aiResponseLength: data.aiResponseLength || 'corto',
        aiUseEmojis: data.aiUseEmojis || 'pocos',
        aiDataCollectionStyle: data.aiDataCollectionStyle || 'gradual',
        adMappings: Array.isArray(data.adMappings) ? data.adMappings : [],
        faqRules: Array.isArray(data.faqRules) ? data.faqRules : [],
        businessName: data.businessName,
        businessInfo: data.businessInfo,
        exchangeRateBs: Number(data.exchangeRateBs) || 0,
      })

      const metaUpdates = {}
      if (data.pageAccessToken) metaUpdates.pageAccessToken = data.pageAccessToken
      if (data.instagramAccountId) metaUpdates.instagramAccountId = data.instagramAccountId
      if (data.metaAppId) metaUpdates.appId = data.metaAppId
      if (data.metaAppSecret) metaUpdates.appSecret = data.metaAppSecret
      if (data.verifyToken) metaUpdates.verifyToken = data.verifyToken

      if (Object.keys(metaUpdates).length > 0) {
        await api.post('/auth/meta-config', metaUpdates)
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['config'] })
      queryClient.invalidateQueries({ queryKey: ['meta-config'] })
      setForm((f) => ({ ...f, geminiApiKey: '', openaiApiKey: '' }))
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    },
    onError: (err) => {
      const apiMsg =
        err.response?.data?.error || err.response?.data?.errors?.[0]?.msg || err.message
      setMetaNotice({
        type: 'error',
        text:
          apiMsg || 'No se pudo guardar la configuración. Revisa tu conexión e inténtalo de nuevo.',
      })
    },
  })

  const handleSave = () => saveConfig.mutate(form)

  const selectPageMutation = useMutation({
    mutationFn: (pageId) => api.post('/auth/meta/select-page', { pageId }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['meta-config'] })
      setMetaNotice({
        type: 'success',
        text: res.data?.message || 'Fanpage actualizada correctamente.',
      })
    },
    onError: (err) => {
      setMetaNotice({
        type: 'error',
        text: err.response?.data?.error || 'No se pudo cambiar la Fanpage.',
      })
    },
  })

  const disconnectMutation = useMutation({
    mutationFn: () => api.post('/auth/meta/disconnect'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['meta-config'] })
      setMetaNotice({ type: 'success', text: 'Cuenta de Meta desconectada.' })
    },
    onError: (err) => {
      setMetaNotice({
        type: 'error',
        text: err.response?.data?.error || 'No se pudo desconectar la cuenta.',
      })
    },
  })

  const handleConnectMeta = async () => {
    setMetaNotice(null)
    setConnectingMeta(true)
    try {
      const appUpdates = {}
      if (form.metaAppId) appUpdates.appId = form.metaAppId
      if (form.metaAppSecret) appUpdates.appSecret = form.metaAppSecret
      if (form.verifyToken) appUpdates.verifyToken = form.verifyToken
      if (Object.keys(appUpdates).length > 0) {
        await api.post('/auth/meta-config', appUpdates)
      }

      const res = await api.get('/auth/meta/login', {
        params:
          metaConfig?.needsReconnect || metaConfig?.pageAccessError ? { rerequest: 1 } : {},
      })
      const authUrl = res.data?.data?.authUrl
      if (!authUrl) {
        throw new Error('No se recibió la URL de inicio de sesión de Facebook.')
      }
      window.location.href = authUrl
    } catch (err) {
      const apiMsg = err.response?.data?.error
      const isNetworkOrServerDown = !err.response || err.response.status >= 500
      setMetaNotice({
        type: 'error',
        text:
          apiMsg ||
          (isNetworkOrServerDown
            ? 'Para conectar con Facebook primero debes encender el backend y conectar MongoDB Atlas (Paso 2).'
            : err.message),
      })
      setConnectingMeta(false)
    }
  }

  const runDiagnostic = async () => {
    setDiagnosing(true)
    setMetaNotice(null)
    try {
      const res = await api.post('/auth/meta/diagnose')
      setDiagnostic(res.data?.data ?? null)
      queryClient.invalidateQueries({ queryKey: ['meta-config'] })
    } catch (err) {
      setMetaNotice({
        type: 'error',
        text: err.response?.data?.error || 'No se pudo revisar la conexión con Meta.',
      })
    } finally {
      setDiagnosing(false)
    }
  }

  const copyOAuthUrl = () => {
    const url = metaConfig?.oauthCallbackUrl || 'http://localhost:3000/api/auth/meta/callback'
    navigator.clipboard.writeText(url).then(() => {
      setCopiedOAuth(true)
      setTimeout(() => setCopiedOAuth(false), 2000)
    })
  }

  const copyToken = () => {
    navigator.clipboard.writeText(form.verifyToken).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  const regenerateToken = () => {
    set('verifyToken', 'mbtoken_' + Math.random().toString(36).substring(2, 10))
  }

  if (isLoading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-64">
        <Loader2 className="animate-spin text-purple-500" size={32} />
      </div>
    )
  }

  const TABS = [
    { id: 'meta', label: 'Meta & Conexión', icon: <Facebook size={16} className="text-blue-500" /> },
    { id: 'ai', label: 'Configuración IA', icon: '🤖' },
    { id: 'automation', label: 'Automatización', icon: '⚙️' },
    { id: 'remarketing', label: 'Remarketing 24h', icon: '⏱️' },
    { id: 'usage', label: 'Consumo & Saldo', icon: '💵' },
    { id: 'advanced', label: 'Desarrollador', icon: <Key size={16} className="text-purple-500" /> },
  ]

  return (
    <div className="p-8 max-w-5xl space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Settings</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            Configure your MetaBot AI platform
            {user?.email && (
              <span className="ml-2 text-xs font-medium text-purple-600 dark:text-purple-400">
                · Cuenta: {user.email}
              </span>
            )}
          </p>
        </div>
        <button
          onClick={handleSave}
          disabled={saveConfig.isPending}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all shadow-sm ${
            saved
              ? 'bg-green-500 text-white'
              : 'bg-purple-500 hover:bg-purple-600 text-white disabled:opacity-50'
          }`}
        >
          {saveConfig.isPending ? (
            <Loader2 size={16} className="animate-spin" />
          ) : saved ? (
            <CheckCircle size={16} />
          ) : (
            <Save size={16} />
          )}
          {saved ? 'Saved!' : 'Save Changes'}
        </button>
      </div>

      {/* Top Horizontal Navigation Tabs Bar */}
      <div className="flex items-center gap-1.5 p-1.5 bg-gray-100 dark:bg-gray-800/80 rounded-2xl overflow-x-auto border border-gray-200 dark:border-gray-700/60 shadow-inner">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap ${
                isActive
                  ? 'bg-white dark:bg-gray-900 text-purple-600 dark:text-purple-400 shadow-md border border-purple-200 dark:border-purple-800'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-white/50 dark:hover:bg-gray-800/50'
              }`}
            >
              <span>{tab.icon}</span>
              <span>{tab.label}</span>
            </button>
          )
        })}
      </div>

      {/* TAB 1: Meta & Conexión */}
      {activeTab === 'meta' && (
        <Section icon="🔑" title="Conexión con Meta (Facebook e Instagram)">
          <div className="space-y-5">
            {/* Automatic OAuth Connection Card */}
            <div className="p-5 rounded-2xl border border-blue-200 dark:border-blue-800 bg-gradient-to-br from-blue-50 to-indigo-50/60 dark:from-blue-950/40 dark:to-indigo-950/30 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-white">
                      <Facebook size={16} className="text-blue-600 dark:text-blue-400" />
                      <Instagram size={16} className="text-pink-600 dark:text-pink-400" />
                      Conexión automática con Facebook e Instagram
                    </span>
                    {(metaConfig?.page?.configured || metaConfig?.pageAccessToken?.configured) && (
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300">
                        Conectado
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-600 dark:text-gray-300">
                    Inicia sesión con tu cuenta de Facebook para detectar tus Fanpages y tu Instagram profesional automáticamente.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                  <button
                    type="button"
                    onClick={runDiagnostic}
                    disabled={diagnosing}
                    className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-purple-200 dark:border-purple-800 bg-white dark:bg-gray-800 text-purple-700 dark:text-purple-300 text-sm font-semibold hover:bg-purple-50 dark:hover:bg-purple-950/30 disabled:opacity-60 transition-colors"
                  >
                    {diagnosing ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <Stethoscope size={16} />
                    )}
                    Revisar conexión
                  </button>
                  <button
                    type="button"
                    onClick={handleConnectMeta}
                    disabled={connectingMeta}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold shadow-sm transition-colors disabled:opacity-60"
                  >
                    {connectingMeta ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <Facebook size={16} />
                    )}
                    {metaConfig?.pageAccessToken?.configured
                      ? 'Reconectar cuenta'
                      : 'Conectar con Facebook'}
                  </button>

                  {metaConfig?.pageAccessToken?.configured && (
                    <button
                      type="button"
                      onClick={() => disconnectMutation.mutate()}
                      disabled={disconnectMutation.isPending}
                      title="Desconectar cuenta"
                      className="p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                    >
                      <Unlink size={16} />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-start gap-2 p-3 rounded-xl text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-900/50">
                <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
                <span>
                  <b>Importante al conectar:</b> deja marcadas <b>TODAS las páginas</b> de tus
                  negocios en la ventana de Facebook. Si desmarcas una, Meta le quita el acceso a la
                  otra cuenta de la plataforma. Aquí solo se usará la Fanpage que elijas abajo.
                </span>
              </div>

              {metaNotice && (
                <div
                  className={`flex items-start gap-2.5 p-3 rounded-xl text-xs font-medium ${
                    metaNotice.type === 'success'
                      ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200'
                      : 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200'
                  }`}
                >
                  {metaNotice.type === 'success' ? (
                    <CheckCircle size={15} className="mt-0.5 flex-shrink-0" />
                  ) : (
                    <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
                  )}
                  <span>{metaNotice.text}</span>
                </div>
              )}

              {metaConfig?.pageConflict && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                  <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
                  <span>{metaConfig.pageConflict}</span>
                </div>
              )}

              {(metaConfig?.pageAccessError || metaConfig?.needsReconnect) && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200">
                  <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
                  <span>
                    {metaConfig.pageAccessError ||
                      'Esta cuenta perdió el acceso a su Fanpage/Instagram. Pulsa "Reconectar cuenta" y deja marcadas TODAS las páginas de tus negocios.'}
                  </span>
                </div>
              )}

              {metaConfig?.commentReplyScopeWarning && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                  <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
                  <span>{metaConfig.commentReplyScopeWarning}</span>
                </div>
              )}

              {metaConfig?.webhookWarning && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                  <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
                  <span>{metaConfig.webhookWarning}</span>
                </div>
              )}

              {metaConfig?.instagramLinkWarning && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200">
                  <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
                  <span>{metaConfig.instagramLinkWarning}</span>
                </div>
              )}

              {metaConfig?.webhookNotes?.length > 0 && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl text-xs bg-blue-50 text-blue-800 border border-blue-200 dark:bg-blue-950/30 dark:text-blue-200 dark:border-blue-900/50">
                  <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
                  <div className="space-y-1">
                    {metaConfig.webhookNotes.map((note, i) => (
                      <p key={i}>{note}</p>
                    ))}
                  </div>
                </div>
              )}

              {(metaConfig?.page?.name || metaConfig?.instagramAccountId?.value) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="p-3 rounded-xl bg-white/80 dark:bg-gray-900/70 border border-blue-100 dark:border-blue-900/50">
                    <p className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400 font-semibold">
                      Fanpage activa
                    </p>
                    <p className="text-sm font-semibold text-gray-900 dark:text-white mt-0.5">
                      {metaConfig?.page?.name || 'Página conectada'}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-white/80 dark:bg-gray-900/70 border border-blue-100 dark:border-blue-900/50">
                    <p className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400 font-semibold">
                      Instagram vinculado
                    </p>
                    <p className="text-sm font-semibold text-gray-900 dark:text-white mt-0.5">
                      {metaConfig?.instagramAccountId?.username
                        ? `@${metaConfig.instagramAccountId.username}`
                        : metaConfig?.instagramAccountId?.value || 'Sin Instagram vinculado'}
                    </p>
                  </div>
                </div>
              )}

              {metaConfig?.availablePages?.length > 1 && (
                <Field
                  label="Cambiar Fanpage activa"
                  hint="Se encontraron varias Fanpages en tu cuenta. Elige con cuál responder. Cada Fanpage/Instagram solo puede estar vinculada a una cuenta de la plataforma."
                >
                  <select
                    value={metaConfig?.page?.id || ''}
                    onChange={(e) => selectPageMutation.mutate(e.target.value)}
                    disabled={selectPageMutation.isPending}
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {metaConfig.availablePages.map((p) => (
                      <option key={p.pageId} value={p.pageId}>
                        {p.pageName}
                        {p.instagramUsername
                          ? ` (@${p.instagramUsername})`
                          : p.instagramAccountId
                            ? ` (IG: ${p.instagramAccountId})`
                            : ' (Solo Facebook)'}
                      </option>
                    ))}
                  </select>
                </Field>
              )}

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
                <span>
                  <b>Último evento de Meta:</b>{' '}
                  {metaConfig?.lastWebhookAt
                    ? `${new Date(metaConfig.lastWebhookAt).toLocaleString()} (${
                        metaConfig.lastWebhookKind || 'Meta'
                      })`
                    : 'Nunca'}
                </span>
                {metaConfig?.page?.configured && !metaConfig?.lastWebhookAt && (
                  <span className="text-amber-700 dark:text-amber-300">
                    Si ya escribiste por Instagram/Facebook y sigue en “Nunca”, Meta no está
                    entregando los eventos a esta cuenta.
                  </span>
                )}
              </div>

              {metaConfig?.lastComment?.at && (
                <div className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white/80 dark:bg-gray-900/60 p-3 text-xs text-gray-600 dark:text-gray-300 space-y-1">
                  <p>
                    <b>Último comentario procesado:</b>{' '}
                    {new Date(metaConfig.lastComment.at).toLocaleString()}
                    {metaConfig.lastComment.platform
                      ? ` · ${metaConfig.lastComment.platform === 'facebook' ? 'Facebook' : 'Instagram'}`
                      : ''}
                    {metaConfig.lastComment.postId
                      ? ` · Publicación ${metaConfig.lastComment.postId}`
                      : ''}
                  </p>
                  {metaConfig.lastComment.text && (
                    <p className="text-gray-500 dark:text-gray-400">
                      Comentario: “{metaConfig.lastComment.text}”
                    </p>
                  )}
                  {metaConfig.lastComment.note && (
                    <p
                      className={
                        metaConfig.lastComment.route === 'ai-general' ||
                        metaConfig.lastComment.route === 'flow-keyword-miss'
                          ? 'text-amber-700 dark:text-amber-300 font-medium'
                          : 'text-gray-600 dark:text-gray-300'
                      }
                    >
                      ↳ {metaConfig.lastComment.note}
                    </p>
                  )}
                </div>
              )}

              {metaConfig?.lastButton?.at && (
                <div className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white/80 dark:bg-gray-900/60 p-3 text-xs text-gray-600 dark:text-gray-300 space-y-1">
                  <p>
                    <b>Último clic en botón del flujo:</b>{' '}
                    {new Date(metaConfig.lastButton.at).toLocaleString()}
                    {metaConfig.lastButton.platform
                      ? ` · ${metaConfig.lastButton.platform === 'facebook' ? 'Facebook' : 'Instagram'}`
                      : ''}
                    {metaConfig.lastButton.title ? ` · “${metaConfig.lastButton.title}”` : ''}
                  </p>
                  {metaConfig.lastButton.note && (
                    <p
                      className={
                        metaConfig.lastButton.outcome === 'sent'
                          ? 'text-green-700 dark:text-green-300 font-medium'
                          : 'text-red-700 dark:text-red-300 font-medium'
                      }
                    >
                      ↳ {metaConfig.lastButton.note}
                    </p>
                  )}
                </div>
              )}

              {metaConfig?.lastDm?.at && (
                <div className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white/80 dark:bg-gray-900/60 p-3 text-xs text-gray-600 dark:text-gray-300 space-y-1">
                  <p>
                    <b>Último DM entrante:</b>{' '}
                    {new Date(metaConfig.lastDm.at).toLocaleString()}
                    {metaConfig.lastDm.platform
                      ? ` · ${metaConfig.lastDm.platform === 'facebook' ? 'Facebook' : 'Instagram'}`
                      : ''}
                    {metaConfig.lastDm.user ? ` · ${metaConfig.lastDm.user}` : ''}
                  </p>
                  {metaConfig.lastDm.note && (
                    <p
                      className={
                        metaConfig.lastDm.outcome === 'error'
                          ? 'text-red-700 dark:text-red-300 font-medium'
                          : metaConfig.lastDm.outcome === 'stored_no_reply'
                            ? 'text-amber-700 dark:text-amber-300 font-medium'
                            : 'text-green-700 dark:text-green-300 font-medium'
                      }
                    >
                      ↳ {metaConfig.lastDm.note}
                    </p>
                  )}
                </div>
              )}

              {metaConfig?.lastMessaging?.at && (
                <div className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white/80 dark:bg-gray-900/60 p-3 text-xs text-gray-600 dark:text-gray-300 space-y-1">
                  <p>
                    <b>Último evento de mensajería recibido:</b>{' '}
                    {new Date(metaConfig.lastMessaging.at).toLocaleString()}
                    {metaConfig.lastMessaging.platform ? ` · ${metaConfig.lastMessaging.platform}` : ''}
                    {metaConfig.lastMessaging.kind ? ` · ${metaConfig.lastMessaging.kind}` : ''}
                    {metaConfig.lastMessaging.sender ? ` · ${metaConfig.lastMessaging.sender}` : ''}
                  </p>
                  {metaConfig.lastMessaging.payload && (
                    <p className="break-all">Payload: {metaConfig.lastMessaging.payload}</p>
                  )}
                  {metaConfig.lastMessaging.note && (
                    <p>↳ {metaConfig.lastMessaging.note}</p>
                  )}
                </div>
              )}

              {metaConfig?.lastStandby?.at && (
                <div className="w-full rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/20 p-3 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                  <p>
                    <b>Último evento standby:</b>{' '}
                    {new Date(metaConfig.lastStandby.at).toLocaleString()}
                    {metaConfig.lastStandby.platform ? ` · ${metaConfig.lastStandby.platform}` : ''}
                    {metaConfig.lastStandby.kind ? ` · ${metaConfig.lastStandby.kind}` : ''}
                    {metaConfig.lastStandby.entry ? ` · entry ${metaConfig.lastStandby.entry}` : ''}
                  </p>
                  <p>Otra app puede tener el control del hilo; el evento no fue respondido por este bot.</p>
                </div>
              )}

              {diagnostic && (
                <div className="space-y-2.5 p-3 rounded-xl border border-purple-200 dark:border-purple-800 bg-white/90 dark:bg-gray-900/70 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-gray-900 dark:text-white">
                      Diagnóstico de conexión
                    </p>
                    <button
                      type="button"
                      onClick={() => setDiagnostic(null)}
                      className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                    >
                      Cerrar
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <DiagItem
                      ok={Boolean(diagnostic.page?.accessOk || metaConfig?.page?.configured)}
                      label="Acceso a la Fanpage"
                      value={
                        diagnostic.page?.name ||
                        metaConfig?.page?.name ||
                        diagnostic.page?.id ||
                        metaConfig?.page?.id ||
                        'Sin Fanpage conectada'
                      }
                    />
                    <DiagItem
                      ok={Boolean(
                        diagnostic.instagram?.linked || metaConfig?.instagramAccountId?.configured
                      )}
                      label="Instagram vinculado"
                      value={
                        diagnostic.instagram?.linked || metaConfig?.instagramAccountId?.configured
                          ? `@${
                              diagnostic.instagram?.linkedUsername ||
                              metaConfig?.instagramAccountId?.username ||
                              diagnostic.instagram?.linkedId ||
                              metaConfig?.instagramAccountId?.value
                            }`
                          : 'No vinculado'
                      }
                    />
                    <DiagItem
                      ok={Boolean(diagnostic.pageWebhooks?.hasMessages)}
                      label="Webhook Fanpage (DMs)"
                      value={
                        diagnostic.pageWebhooks?.fields?.length
                          ? `Antes: ${
                              diagnostic.pageWebhooks.fieldsBeforeRepairError
                                ? `no leído (${diagnostic.pageWebhooks.fieldsBeforeRepairError})`
                                : (diagnostic.pageWebhooks.fieldsBeforeRepair || []).join(', ') ||
                                  'ninguno'
                            } · Ahora: ${diagnostic.pageWebhooks.fields.join(', ')}`
                          : diagnostic.pageWebhooks?.error || 'Sin datos'
                      }
                    />
                    <DiagItem
                      ok={Boolean(
                        (diagnostic.instagramWebhooks?.hasMessages ||
                          diagnostic.pageWebhooks?.hasMessages) &&
                          (diagnostic.instagramWebhooks?.hasPostbacks ||
                            diagnostic.pageWebhooks?.hasPostbacks)
                      )}
                      label="Webhook Instagram (DMs y clics de botones)"
                      value={
                        diagnostic.instagramWebhooks?.fields?.length
                          ? `Antes: ${
                              diagnostic.instagramWebhooks.fieldsBeforeRepairError
                                ? `no leído (${diagnostic.instagramWebhooks.fieldsBeforeRepairError})`
                                : (diagnostic.instagramWebhooks.fieldsBeforeRepair || []).join(
                                    ', '
                                  ) || 'ninguno'
                            } · Ahora: ${diagnostic.instagramWebhooks.fields.join(', ')}`
                          : diagnostic.pageWebhooks?.hasMessages
                            ? `Usa la suscripción de la Fanpage${
                                diagnostic.pageWebhooks?.hasPostbacks
                                  ? ' (incluye postbacks)'
                                  : ' (sin postbacks)'
                              }`
                            : diagnostic.instagramWebhooks?.error || 'Sin datos'
                      }
                    />
                  </div>

                  {diagnostic.appWebhooks?.ok && (
                    <p className="text-gray-600 dark:text-gray-300">
                      <b>Webhooks de la app Meta:</b>{' '}
                      {['page', 'instagram']
                        .map((obj) => {
                          const entry = diagnostic.appWebhooks.objects?.[obj]
                          return `${obj}: ${
                            entry ? (entry.active ? 'activo' : 'inactivo') : 'sin configurar'
                          }${entry?.fields?.length ? ` [${entry.fields.join(', ')}]` : ''}`
                        })
                        .join(' · ')}
                    </p>
                  )}

                  {diagnostic.tokens && (
                    <div className="space-y-2 rounded-lg border border-gray-200 dark:border-gray-700 p-3 text-xs text-gray-700 dark:text-gray-300">
                      <b>Tokens de Meta (metadatos; nunca se muestran los valores secretos)</b>
                      {[diagnostic.tokens.userToken, diagnostic.tokens.pageToken].map((token) => (
                        <div key={token.label}>
                          <b>{token.label}:</b>{' '}
                          {!token.configured
                            ? 'no guardado'
                            : !token.checked
                              ? `no se pudo consultar${token.error ? ` — ${token.error}` : ''}`
                              : `${token.isValid ? 'válido' : 'inválido'} · tipo ${token.type || 'desconocido'} · app ${token.tokenAppId || 'desconocida'}${token.appIdMatches === false ? ' (no coincide)' : ''} · vence ${token.expiresAt ? new Date(token.expiresAt).toLocaleString() : token.expiresNever ? 'no expira (según Graph)' : 'sin fecha reportada'} · acceso a datos ${token.dataAccessExpiresAt ? new Date(token.dataAccessExpiresAt).toLocaleString() : token.dataAccessNever ? 'no expira (según Graph)' : 'sin fecha reportada'}`}
                          {token.scopes?.length > 0 && (
                            <p className="mt-1 break-words">Scopes: {token.scopes.join(', ')}</p>
                          )}
                          {token.granularScopes?.length > 0 && (
                            <p className="mt-1 break-words">
                              Permisos por activo: {token.granularScopes.map((item) => `${item.scope} → ${item.targetIds.join(', ') || 'sin target'}`).join(' · ')}
                            </p>
                          )}
                        </div>
                      ))}
                      {diagnostic.tokens.userPermissions?.checked && (
                        <p className="break-words">
                          Permisos del usuario: {diagnostic.tokens.userPermissions.granted.join(', ') || 'ninguno'}
                          {diagnostic.tokens.userPermissions.declined?.length > 0 && ` · No otorgados: ${diagnostic.tokens.userPermissions.declined.map((item) => `${item.permission} (${item.status})`).join(', ')}`}
                        </p>
                      )}
                      {diagnostic.tokens.appRole?.checked && (
                        <p>
                          Rol del usuario que autorizó la app: {diagnostic.tokens.appRole.hasRole ? diagnostic.tokens.appRole.role || 'sí' : 'no aparece en los roles de esta app'}
                        </p>
                      )}
                      <p>{diagnostic.tokens.reviewNotice}</p>
                    </div>
                  )}

                  {diagnostic.appWebhooks?.pageRepair?.attempted && (
                    <p className={diagnostic.appWebhooks.pageRepair.ok
                      ? 'p-2 rounded-lg bg-green-50 text-green-800 dark:bg-green-950/30 dark:text-green-200'
                      : 'p-2 rounded-lg bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-200'}>
                      {diagnostic.appWebhooks.pageRepair.ok ? '✅' : '⚠️'}{' '}
                      Webhook app Meta (Page): {diagnostic.appWebhooks.pageRepair.ok
                        ? `campos: ${diagnostic.appWebhooks.pageRepair.fieldsAfter.join(', ')}`
                        : diagnostic.appWebhooks.pageRepair.error}
                    </p>
                  )}

                  {diagnostic.appWebhooks?.instagramRepair?.attempted && (
                    <p className={diagnostic.appWebhooks.instagramRepair.ok
                      ? 'p-2 rounded-lg bg-green-50 text-green-800 dark:bg-green-950/30 dark:text-green-200'
                      : 'p-2 rounded-lg bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-200'}>
                      {diagnostic.appWebhooks.instagramRepair.ok ? '✅' : '⚠️'}{' '}
                      Webhook app Meta (Instagram): {diagnostic.appWebhooks.instagramRepair.ok
                        ? `campos: ${diagnostic.appWebhooks.instagramRepair.fieldsAfter.join(', ')}`
                        : diagnostic.appWebhooks.instagramRepair.error}
                    </p>
                  )}

                  {diagnostic.repaired?.map((msg, i) => (
                    <p
                      key={`rep-${i}`}
                      className="p-2 rounded-lg bg-green-50 text-green-800 dark:bg-green-950/30 dark:text-green-200"
                    >
                      ✅ {msg}
                    </p>
                  ))}
                  {diagnostic.warnings?.map((msg, i) => (
                    <p
                      key={`warn-${i}`}
                      className="p-2 rounded-lg bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-200"
                    >
                      ⚠️ {msg}
                    </p>
                  ))}
                  {diagnostic.notes?.map((msg, i) => (
                    <p
                      key={`note-${i}`}
                      className="p-2 rounded-lg bg-gray-50 text-gray-700 dark:bg-gray-800/60 dark:text-gray-300"
                    >
                      ℹ️ {msg}
                    </p>
                  ))}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-xs text-gray-600 dark:text-gray-400">
                <span>URL de redirección OAuth para Meta for Developers:</span>
                <div className="flex items-center gap-1.5">
                  <code className="px-2 py-1 rounded bg-white/80 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 font-mono text-[11px] text-purple-700 dark:text-purple-300">
                    {metaConfig?.oauthCallbackUrl ||
                      'http://localhost:3000/api/auth/meta/callback'}
                  </code>
                  <button
                    type="button"
                    onClick={copyOAuthUrl}
                    title="Copiar URL OAuth"
                    className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500"
                  >
                    {copiedOAuth ? (
                      <CheckCircle size={13} className="text-green-500" />
                    ) : (
                      <Copy size={13} />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </Section>
      )}

      {/* TAB 2: Configuración de IA */}
      {activeTab === 'ai' && (
        <Section icon="🤖" title="Configuración de IA">
          <div className="space-y-5">
            <Field
              label="System Prompt"
              hint="Define la personalidad y las reglas generales del asistente. No escribas aquí productos, precios ni tasas: el sistema agrega el catálogo y la tasa de este negocio automáticamente. Las reglas de seguridad y precios del sistema tienen prioridad sobre instrucciones contradictorias."
            >
              <textarea
                value={form.systemPrompt || ''}
                onChange={(e) => set('systemPrompt', e.target.value)}
                rows={5}
                className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm text-gray-900 dark:text-white resize-none focus:outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                placeholder="Eres un asistente de ventas amigable..."
              />
            </Field>

            {/* Personalidad rápida del Agente */}
            <div className="p-4 rounded-2xl border border-purple-100 dark:border-purple-900/40 bg-purple-50/40 dark:bg-purple-950/20 space-y-4">
              <div>
                <p className="text-sm font-bold text-gray-900 dark:text-white">
                  🎭 Personalidad rápida del Agente de Ventas
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Ajusta cómo habla tu bot y cómo pide los datos para cerrar pedidos.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Nombre del asesor (opcional)
                  </label>
                  <input
                    type="text"
                    value={form.aiAgentName || ''}
                    onChange={(e) => set('aiAgentName', e.target.value)}
                    placeholder="Ej: Valeria"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Tono
                  </label>
                  <select
                    value={form.aiTone || 'cercano'}
                    onChange={(e) => set('aiTone', e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                  >
                    <option value="cercano">Cercano (tipo WhatsApp/IG)</option>
                    <option value="profesional">Profesional</option>
                    <option value="alegre">Alegre y entusiasta</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Trato
                  </label>
                  <select
                    value={form.aiTreatment || 'tu'}
                    onChange={(e) => set('aiTreatment', e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                  >
                    <option value="tu">Tú</option>
                    <option value="usted">Usted</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Largo de respuesta
                  </label>
                  <select
                    value={form.aiResponseLength || 'corto'}
                    onChange={(e) => set('aiResponseLength', e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                  >
                    <option value="muy_corto">Muy corto (1-2 frases)</option>
                    <option value="corto">Corto (2-4 frases)</option>
                    <option value="detallado">Detallado</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Emojis
                  </label>
                  <select
                    value={form.aiUseEmojis || 'pocos'}
                    onChange={(e) => set('aiUseEmojis', e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                  >
                    <option value="no">No usar emojis</option>
                    <option value="pocos">Pocos (1-2 por mensaje)</option>
                    <option value="si">Sí, natural</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Cómo pide los datos
                  </label>
                  <select
                    value={form.aiDataCollectionStyle || 'gradual'}
                    onChange={(e) => set('aiDataCollectionStyle', e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                  >
                    <option value="gradual">De a poco (1-2 datos)</option>
                    <option value="all_at_once">Todos en un mensaje</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Simulador en Vivo */}
            <div className="p-4 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-gray-900 dark:text-white">
                    🧪 Simulador de Agente IA en Vivo
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Prueba cómo responde tu bot y qué datos del pedido extrae en tiempo real (guarda cambios primero).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSimMessages([])
                    setSimLeadForm({})
                    setSimError('')
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800"
                >
                  Reiniciar
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 flex flex-col border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden bg-gray-50 dark:bg-gray-950">
                  <div className="h-56 overflow-y-auto p-3 space-y-2">
                    {simMessages.length === 0 && (
                      <p className="text-xs text-gray-400 text-center py-12">
                        Escribe un mensaje abajo (ej: &quot;Hola, quiero una franela en Maracaibo&quot;) para probar.
                      </p>
                    )}
                    {simMessages.map((m, idx) => (
                      <div
                        key={idx}
                        className={`flex ${m.role === 'user' ? 'justify-start' : 'justify-end'}`}
                      >
                        <div
                          className={`max-w-[85%] px-3 py-2 rounded-xl text-xs whitespace-pre-wrap ${
                            m.role === 'user'
                              ? 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white border border-gray-200 dark:border-gray-700'
                              : 'bg-purple-600 text-white'
                          }`}
                        >
                          {m.content}
                        </div>
                      </div>
                    ))}
                  </div>
                  {simError && (
                    <p className="px-3 py-1.5 text-xs text-red-600 bg-red-50 dark:bg-red-950/30">
                      {simError}
                    </p>
                  )}
                  <div className="p-2 border-t border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 flex gap-2">
                    <input
                      type="text"
                      value={simInput}
                      onChange={(e) => setSimInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && simInput.trim() && !simLoading) {
                          e.preventDefault()
                          document.getElementById('sim-send-btn')?.click()
                        }
                      }}
                      placeholder="Escribe como cliente..."
                      className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
                    />
                    <button
                      id="sim-send-btn"
                      type="button"
                      disabled={simLoading || !simInput.trim()}
                      onClick={async () => {
                        const text = simInput.trim()
                        if (!text) return
                        setSimInput('')
                        setSimError('')
                        const nextHistory = [...simMessages, { role: 'user', content: text }]
                        setSimMessages(nextHistory)
                        setSimLoading(true)
                        try {
                          const res = await api.post('/config/ai-simulator', {
                            message: text,
                            history: simMessages,
                            leadForm: simLeadForm,
                          })
                          const data = res.data?.data
                          if (data?.reply) {
                            setSimMessages((prev) => [
                              ...prev,
                              { role: 'assistant', content: data.reply },
                            ])
                          }
                          if (data?.leadForm) {
                            setSimLeadForm(data.leadForm)
                          }
                        } catch (err) {
                          setSimError(err?.response?.data?.error || 'Error al simular respuesta')
                        } finally {
                          setSimLoading(false)
                        }
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-40"
                    >
                      {simLoading ? '...' : 'Enviar'}
                    </button>
                  </div>
                </div>

                {/* Lo que entendió la IA */}
                <div className="p-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/60 space-y-2 text-xs">
                  <p className="font-bold text-gray-900 dark:text-white">Lo que entendió la IA</p>
                  {[
                    ['Producto', simLeadForm.productName],
                    ['Nombre', simLeadForm.name],
                    ['Teléfono', simLeadForm.phone],
                    ['Cédula', simLeadForm.cedula],
                    ['Ciudad', simLeadForm.city],
                    ['Transportadora', simLeadForm.carrier],
                    ['Pin Maps', simLeadForm.mapsUrl ? 'Recibido ✅' : ''],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <span className="text-gray-500 dark:text-gray-400">{k}:</span>
                      <span className="font-semibold text-gray-900 dark:text-white text-right truncate max-w-[140px]">
                        {v || <span className="text-gray-400 font-normal">—</span>}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Mapeo de Anuncios (Ad ID -> Producto) */}
            <div className="p-4 rounded-2xl border border-blue-100 dark:border-blue-900/40 bg-blue-50/30 dark:bg-blue-950/20 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-gray-900 dark:text-white">
                    📣 Atribución de Anuncios (Ad ID → Producto)
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Asocia el ID de tu anuncio de Meta Ads con un producto para que el bot sepa qué vino a comprar el cliente.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    set('adMappings', [
                      ...(form.adMappings || []),
                      { adId: '', adName: '', platform: 'all', productName: '' },
                    ])
                  }
                  className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700"
                >
                  + Agregar Anuncio
                </button>
              </div>
              <div className="space-y-2">
                {(form.adMappings || []).map((ad, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white dark:bg-gray-900 p-2.5 rounded-xl border border-gray-200 dark:border-gray-800">
                    <input
                      type="text"
                      value={ad.adId || ''}
                      onChange={(e) => {
                        const next = [...(form.adMappings || [])]
                        next[idx] = { ...next[idx], adId: e.target.value }
                        set('adMappings', next)
                      }}
                      placeholder="ID del Anuncio (Meta)"
                      className="sm:col-span-4 px-2.5 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={ad.adName || ''}
                      onChange={(e) => {
                        const next = [...(form.adMappings || [])]
                        next[idx] = { ...next[idx], adName: e.target.value }
                        set('adMappings', next)
                      }}
                      placeholder="Nombre (ej: Envío Gratis)"
                      className="sm:col-span-3 px-2.5 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={ad.productName || ''}
                      onChange={(e) => {
                        const next = [...(form.adMappings || [])]
                        next[idx] = { ...next[idx], productName: e.target.value }
                        set('adMappings', next)
                      }}
                      placeholder="Producto que vende"
                      className="sm:col-span-4 px-2.5 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const next = [...(form.adMappings || [])]
                        next.splice(idx, 1)
                        set('adMappings', next)
                      }}
                      className="sm:col-span-1 text-xs text-red-500 hover:text-red-700 font-bold"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Respuestas / FAQs y Objeciones */}
            <div className="p-4 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-gray-900 dark:text-white">
                    💬 Respuestas y Objeciones ({(form.faqRules || []).length})
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Respuestas exactas para envíos, pagos, garantía y objeciones comunes.
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await api.post('/config/seed-faq-templates')
                      if (res.data?.data) set('faqRules', res.data.data)
                    }}
                    className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300"
                  >
                    Cargar 15 plantillas base
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      set('faqRules', [
                        ...(form.faqRules || []),
                        { category: 'business', title: 'Nueva respuesta', keywords: [], answer: '' },
                      ])
                    }
                    className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-purple-600 text-white hover:bg-purple-700"
                  >
                    + Agregar
                  </button>
                </div>
              </div>
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {(form.faqRules || []).map((rule, idx) => (
                  <div key={idx} className="p-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40 space-y-2 text-xs">
                    <div className="flex items-center gap-2">
                      <select
                        value={rule.category || 'business'}
                        onChange={(e) => {
                          const next = [...(form.faqRules || [])]
                          next[idx] = { ...next[idx], category: e.target.value }
                          set('faqRules', next)
                        }}
                        className="px-2 py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                      >
                        <option value="business">Negocio</option>
                        <option value="objection">Objeción</option>
                      </select>
                      <input
                        type="text"
                        value={rule.title || ''}
                        onChange={(e) => {
                          const next = [...(form.faqRules || [])]
                          next[idx] = { ...next[idx], title: e.target.value }
                          set('faqRules', next)
                        }}
                        placeholder="Tema (ej: Formas de pago)"
                        className="flex-1 px-2.5 py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white font-semibold"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next = [...(form.faqRules || [])]
                          next.splice(idx, 1)
                          set('faqRules', next)
                        }}
                        className="text-red-500 hover:text-red-700 font-bold px-1"
                      >
                        ✕
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={rule.answer || ''}
                      onChange={(e) => {
                        const next = [...(form.faqRules || [])]
                        next[idx] = { ...next[idx], answer: e.target.value }
                        set('faqRules', next)
                      }}
                      placeholder="Lo que contesta el agente..."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                    />
                  </div>
                ))}
              </div>
            </div>

            <Field
              label="Proveedor y Modelo de IA"
              hint="Elige la IA que responderá y el modelo según tu presupuesto."
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  {
                    id: 'gemini',
                    label: 'Google Gemini',
                    sub:
                      GEMINI_MODELS.find(
                        (x) => x.id === (form.geminiModel || 'gemini-3.5-flash-lite')
                      )?.label || 'Gemini 3.5 Flash-Lite',
                    emoji: '✨',
                    configured: config?.geminiApiKeyConfigured,
                  },
                  {
                    id: 'openai',
                    label: 'OpenAI',
                    sub:
                      OPENAI_MODELS.find((x) => x.id === (form.openaiModel || 'gpt-4o-mini'))
                        ?.label || 'GPT-4o mini',
                    emoji: '🤖',
                    configured: config?.openaiApiKeyConfigured,
                  },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => set('aiModel', m.id)}
                    className={`flex items-center gap-3 p-4 rounded-xl border-2 transition-all text-left ${
                      form.aiModel === m.id
                        ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/20'
                        : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                    }`}
                  >
                    <span className="text-2xl">{m.emoji}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-gray-900 dark:text-white">
                          {m.label}
                        </p>
                        {m.configured && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300">
                            API lista
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{m.sub}</p>
                    </div>
                    {form.aiModel === m.id && (
                      <CheckCircle size={16} className="ml-auto text-purple-500 flex-shrink-0" />
                    )}
                  </button>
                ))}
              </div>

              {config &&
                form.aiModel &&
                !(form.aiModel === 'openai'
                  ? config.openaiApiKeyConfigured
                  : config.geminiApiKeyConfigured) && (
                  <div className="mt-3 p-3 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs">
                    ⚠️ El proveedor seleccionado (
                    {form.aiModel === 'openai' ? 'OpenAI' : 'Google Gemini'}) no tiene API key
                    configurada. La IA no podrá responder a comentarios ni DMs hasta que agregues
                    una clave o cambies de proveedor.
                  </div>
                )}

              <div className="mt-3 p-4 rounded-xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 space-y-2.5">
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Modelo activo de {form.aiModel === 'openai' ? 'OpenAI' : 'Google Gemini'}
                </p>
                <div className="space-y-2">
                  {(form.aiModel === 'openai' ? OPENAI_MODELS : GEMINI_MODELS).map((modelOpt) => {
                    const fieldName = form.aiModel === 'openai' ? 'openaiModel' : 'geminiModel'
                    const currentModel =
                      form[fieldName] ||
                      (form.aiModel === 'openai' ? 'gpt-4o-mini' : 'gemini-3.5-flash-lite')
                    const isSelected = currentModel === modelOpt.id
                    return (
                      <label
                        key={modelOpt.id}
                        className={`flex items-center justify-between gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                          isSelected
                            ? 'border-purple-500 bg-white dark:bg-gray-900 shadow-sm'
                            : 'border-gray-200 dark:border-gray-700 hover:bg-white/60 dark:hover:bg-gray-900/50'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="radio"
                            name="selectedSpecificModel"
                            checked={isSelected}
                            onChange={() => set(fieldName, modelOpt.id)}
                            className="accent-purple-600"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-gray-900 dark:text-white">
                                {modelOpt.label}
                              </span>
                              <span
                                className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                                  modelOpt.badge.includes('Más económico')
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                                    : 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
                                }`}
                              >
                                {modelOpt.badge}
                              </span>
                            </div>
                          </div>
                        </div>
                        <span className="text-xs font-mono text-gray-500 dark:text-gray-400 flex-shrink-0">
                          {modelOpt.price}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <Field
                  label={
                    <span className="inline-flex items-center gap-2">
                      Google Gemini API Key
                      {config?.hasCustomGeminiKey ? (
                        <span className="text-[11px] font-semibold text-green-600 dark:text-green-400">
                          ✓ Guardada
                        </span>
                      ) : config?.geminiApiKeyConfigured ? (
                        <span className="text-[11px] text-gray-500">Usando clave del servidor</span>
                      ) : null}
                    </span>
                  }
                  hint={
                    <>
                      Gratis en{' '}
                      <a
                        href="https://aistudio.google.com/apikey"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-purple-600 dark:text-purple-400 underline"
                      >
                        aistudio.google.com
                      </a>
                    </>
                  }
                >
                  <input
                    type="password"
                    value={form.geminiApiKey || ''}
                    onChange={(e) => set('geminiApiKey', e.target.value)}
                    placeholder={
                      config?.hasCustomGeminiKey
                        ? '•••••••• (dejar vacío para mantener)'
                        : 'AIzaSy...'
                    }
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                  />
                </Field>

                <Field
                  label={
                    <span className="inline-flex items-center gap-2">
                      OpenAI API Key
                      {config?.hasCustomOpenaiKey ? (
                        <span className="text-[11px] font-semibold text-green-600 dark:text-green-400">
                          ✓ Guardada
                        </span>
                      ) : config?.openaiApiKeyConfigured ? (
                        <span className="text-[11px] text-gray-500">Usando clave del servidor</span>
                      ) : null}
                    </span>
                  }
                  hint={
                    <>
                      Obtén tu clave en{' '}
                      <a
                        href="https://platform.openai.com/api-keys"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-purple-600 dark:text-purple-400 underline"
                      >
                        platform.openai.com
                      </a>
                    </>
                  }
                >
                  <input
                    type="password"
                    value={form.openaiApiKey || ''}
                    onChange={(e) => set('openaiApiKey', e.target.value)}
                    placeholder={
                      config?.hasCustomOpenaiKey
                        ? '•••••••• (dejar vacío para mantener)'
                        : 'sk-...'
                    }
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                  />
                </Field>
              </div>
            </Field>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <Field label="Language / Idioma">
                <select
                  value={form.language || 'es'}
                  onChange={(e) => set('language', e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                >
                  <option value="es">🇪🇸 Español</option>
                  <option value="en">🇺🇸 English</option>
                  <option value="pt">🇧🇷 Português</option>
                </select>
              </Field>

              <Field label="Business Name">
                <input
                  value={form.businessName || ''}
                  onChange={(e) => set('businessName', e.target.value)}
                  placeholder="Mi Tienda Online"
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
              </Field>
            </div>

            <Field
              label="Business Info"
              hint="Información adicional del negocio que el AI usará como contexto (horarios, políticas, etc)."
            >
              <textarea
                value={form.businessInfo || ''}
                onChange={(e) => set('businessInfo', e.target.value)}
                rows={3}
                placeholder="Tienda de ropa. Envíos a todo el país. Horario: Lun-Vie 9-18hs."
                className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm text-gray-900 dark:text-white resize-none focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
            </Field>

            <Field
              label="Tasa del Día (Bs. por 1 USD)"
              hint="La tasa se usa para calcular el equivalente de los precios base en USD. La IA responde en USD por defecto y solo indica el monto en Bs. si el cliente pregunta o solicita pagar en bolívares."
            >
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.exchangeRateBs ?? 0}
                onChange={(e) => set('exchangeRateBs', parseFloat(e.target.value) || 0)}
                placeholder="Ej: 52.50"
                className="w-full sm:w-64 px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
            </Field>

            <div className="flex justify-end pt-3">
              <button
                onClick={handleSave}
                disabled={saveConfig.isPending}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-purple-500 hover:bg-purple-600 text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {saveConfig.isPending ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                Guardar Configuración IA
              </button>
            </div>
          </div>
        </Section>
      )}

      {/* TAB 3: Automatización */}
      {activeTab === 'automation' && (
        <Section icon="⚙️" title="Automatización de Respuestas">
          <div className="space-y-4">
            <div className="flex items-center justify-between p-4 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-100 dark:border-gray-700">
              <div>
                <p className="text-sm font-semibold text-gray-900 dark:text-white">
                  Auto-reply to Comments
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  La IA responde con texto libre los comentarios de publicaciones SIN un flujo
                  activo. Si la publicación tiene un flujo en Automations, se usan sus respuestas
                  configuradas.
                </p>
              </div>
              <ToggleSwitch
                checked={form.autoReplyComments ?? false}
                onChange={(v) => set('autoReplyComments', v)}
              />
            </div>

            <div className="flex items-center justify-between p-4 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-100 dark:border-gray-700">
              <div>
                <p className="text-sm font-semibold text-gray-900 dark:text-white">
                  Auto-reply to DMs
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  El AI responde automáticamente a mensajes directos
                </p>
              </div>
              <ToggleSwitch
                checked={form.autoReplyDMs ?? false}
                onChange={(v) => set('autoReplyDMs', v)}
              />
            </div>

            <div className="p-4 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-100 dark:border-gray-700 space-y-2">
              <div>
                <p className="text-sm font-semibold text-gray-900 dark:text-white">
                  Tiempo de espera antes de responder (Delay)
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Simula un tiempo de respuesta humano antes de enviar el DM (0 = inmediato, máx. 5
                  minutos).
                </p>
              </div>
              <div className="flex items-center gap-3 pt-1">
                <input
                  type="number"
                  min="0"
                  max="300"
                  step="1"
                  value={form.replyDelayValue ?? 0}
                  onChange={(e) =>
                    set('replyDelayValue', Math.max(0, parseFloat(e.target.value) || 0))
                  }
                  className="w-28 px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <select
                  value={form.replyDelayUnit ?? 'seconds'}
                  onChange={(e) => set('replyDelayUnit', e.target.value)}
                  className="px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="seconds">Segundos</option>
                  <option value="minutes">Minutos</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end pt-3">
              <button
                onClick={handleSave}
                disabled={saveConfig.isPending}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-purple-500 hover:bg-purple-600 text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {saveConfig.isPending ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                Guardar Automatización
              </button>
            </div>
          </div>
        </Section>
      )}

      {/* TAB 4: Remarketing */}
      {activeTab === 'remarketing' && (
        <Section icon="⏱️" title="Remarketing y Ventana de 24 horas">
          <div className="space-y-4">
            <div className="flex items-center justify-between py-2">
              <div>
                <p className="text-sm font-medium text-gray-800 dark:text-gray-200">
                  Activar Remarketing Automático
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Envía un mensaje de seguimiento si el cliente no responde, siempre antes de que
                  cierre la ventana de 24h de Meta.
                </p>
              </div>
              <ToggleSwitch
                checked={form.remarketingEnabled ?? false}
                onChange={(v) => set('remarketingEnabled', v)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-gray-100 dark:border-gray-800">
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                  Esperar (horas) antes de enviar
                </label>
                <input
                  type="number"
                  min="0.5"
                  max="23"
                  step="0.5"
                  value={form.remarketingDelayHours ?? 2}
                  onChange={(e) => set('remarketingDelayHours', parseFloat(e.target.value) || 2)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Mín. 0.5h — Máx. 23h (para respetar el límite de 24h).
                </p>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                  Mensaje de Remarketing
                </label>
                <textarea
                  rows={3}
                  value={form.remarketingMessage ?? ''}
                  onChange={(e) => set('remarketingMessage', e.target.value)}
                  placeholder="Ej: ¡Hola! 👋 ¿Pudiste ver nuestro catálogo?..."
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="flex justify-end pt-3">
              <button
                onClick={handleSave}
                disabled={saveConfig.isPending}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-purple-500 hover:bg-purple-600 text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {saveConfig.isPending ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                Guardar Remarketing
              </button>
            </div>
          </div>
        </Section>
      )}

      {/* TAB 5: Consumo & Saldo */}
      {activeTab === 'usage' && (
        <Section icon="💵" title="Consumo y Saldo de APIs (Gemini / OpenAI)">
          <div className="space-y-4">
            {config?.aiUsage?.aiQuotaExhausted ? (
              <div className="p-4 rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/40 dark:border-red-800 text-red-800 dark:text-red-200 text-sm">
                <p className="font-semibold">
                  ⚠️ Alerta: Sin saldo o cuota agotada en{' '}
                  {(config.aiUsage.aiLastErrorProvider || 'IA').toUpperCase()}
                </p>
                {config.aiUsage.aiLastErrorMessage && (
                  <p className="text-xs mt-1 opacity-90">{config.aiUsage.aiLastErrorMessage}</p>
                )}
              </div>
            ) : config?.aiUsage?.aiLastErrorMessage ? (
              <div className="p-4 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-sm">
                <p className="font-semibold">
                  ⚠️ La IA falló en el último intento (
                  {(config.aiUsage.aiLastErrorProvider || 'IA').toUpperCase()})
                </p>
                <p className="text-xs mt-1 opacity-90">{config.aiUsage.aiLastErrorMessage}</p>
                <p className="text-xs mt-1 opacity-80">
                  Mientras no se corrija, los DMs y comentarios de esta cuenta no recibirán
                  respuesta automática.
                </p>
              </div>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-gray-800 dark:text-gray-200">
                    Google Gemini
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 font-medium">
                    Plan Gratis
                  </span>
                </div>
                <p className="text-2xl font-bold text-gray-900 dark:text-white mt-2">$0.00 USD</p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  Tokens:{' '}
                  {(
                    (config?.aiUsage?.geminiInputTokens || 0) +
                    (config?.aiUsage?.geminiOutputTokens || 0)
                  ).toLocaleString()}
                </p>
              </div>

              <div className="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-gray-800 dark:text-gray-200">
                    OpenAI
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 font-medium">
                    Pago por uso
                  </span>
                </div>
                <p className="text-2xl font-bold text-gray-900 dark:text-white mt-2">
                  ${Number(config?.aiUsage?.openaiEstimatedCostUsd || 0).toFixed(4)} USD
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  Tokens:{' '}
                  {(
                    (config?.aiUsage?.openaiInputTokens || 0) +
                    (config?.aiUsage?.openaiOutputTokens || 0)
                  ).toLocaleString()}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <p className="text-xs text-gray-400">
                Estimación basada en tokens procesados. Si una API devuelve error de saldo/cuota,
                aparecerá la alerta arriba.
              </p>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await api.post('/config/reset-usage')
                    queryClient.invalidateQueries({ queryKey: ['config'] })
                    setMetaNotice({
                      type: 'success',
                      text: 'Contadores y alertas de IA reiniciados.',
                    })
                  } catch {
                    setMetaNotice({
                      type: 'error',
                      text: 'No se pudo reiniciar el consumo.',
                    })
                  }
                }}
                className="text-xs font-medium text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white underline shrink-0 ml-3"
              >
                Reiniciar contadores
              </button>
            </div>
          </div>
        </Section>
      )}

      {/* TAB 6: Desarrollador & Webhooks */}
      {activeTab === 'advanced' && (
        <div className="space-y-6">
          <Section icon="🔑" title="Configuración Técnica Avanzada (Meta App ID / Tokens Manuales)">
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-4 bg-blue-50 dark:bg-blue-900/20 rounded-xl border border-blue-100 dark:border-blue-800">
                <Key size={16} className="text-blue-500 mt-0.5 flex-shrink-0" />
                <p className="text-sm text-blue-700 dark:text-blue-300">
                  Credenciales manuales para la app de Meta en{' '}
                  <a
                    href="https://developers.facebook.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline font-medium inline-flex items-center gap-1"
                  >
                    developers.facebook.com <ExternalLink size={12} />
                  </a>
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Meta App ID">
                  <input
                    value={form.metaAppId || ''}
                    onChange={(e) => set('metaAppId', e.target.value)}
                    placeholder="1234567890"
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                  />
                </Field>

                <Field label="Meta App Secret">
                  <input
                    type="password"
                    value={form.metaAppSecret || ''}
                    onChange={(e) => set('metaAppSecret', e.target.value)}
                    placeholder="••••••••••••••••"
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                  />
                </Field>

                <Field label="Verify Token" hint="Token para verificar el webhook con Meta.">
                  <div className="flex gap-2">
                    <input
                      value={form.verifyToken || ''}
                      onChange={(e) => set('verifyToken', e.target.value)}
                      className="flex-1 px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                    />
                    <button
                      onClick={copyToken}
                      type="button"
                      title="Copiar token"
                      className="p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 transition-colors"
                    >
                      {copied ? <CheckCircle size={15} className="text-green-500" /> : <Copy size={15} />}
                    </button>
                    <button
                      onClick={regenerateToken}
                      type="button"
                      title="Generar nuevo token"
                      className="p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 transition-colors"
                    >
                      <RefreshCw size={15} />
                    </button>
                  </div>
                </Field>

                <Field label="Instagram Account ID (Opcional)">
                  <input
                    value={form.instagramAccountId || ''}
                    onChange={(e) => set('instagramAccountId', e.target.value)}
                    placeholder="17841400008460056"
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                  />
                </Field>

                <Field label="Page Access Token (Manual)" hint="Token de acceso permanente de tu Página de Facebook.">
                  <input
                    type="password"
                    value={form.pageAccessToken || ''}
                    onChange={(e) => set('pageAccessToken', e.target.value)}
                    placeholder="EAAxxxxxxxxxxxxxxx"
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-mono sm:col-span-2"
                  />
                </Field>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  onClick={handleSave}
                  disabled={saveConfig.isPending}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-sm font-semibold hover:bg-gray-700 dark:hover:bg-gray-100 transition-colors"
                >
                  {saveConfig.isPending ? <Loader2 size={14} className="animate-spin" /> : <Key size={14} />}
                  Guardar Credenciales Técnicas
                </button>
              </div>
            </div>
          </Section>

          <Section icon="📋" title="Instrucciones de Configuración de Webhooks">
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-4 bg-purple-50 dark:bg-purple-900/20 rounded-xl border border-purple-100 dark:border-purple-800">
                <BookOpen size={16} className="text-purple-500 mt-0.5 flex-shrink-0" />
                <p className="text-sm text-purple-700 dark:text-purple-300 font-medium">
                  Pasos para conectar tu plataforma con Meta manualmente
                </p>
              </div>

              <ol className="space-y-4">
                {[
                  { n: 1, text: 'Ve a', link: 'https://developers.facebook.com', linkText: 'developers.facebook.com', rest: 'e inicia sesión con tu cuenta.' },
                  { n: 2, text: 'Crea una nueva aplicación de tipo', bold: 'Business', rest: '.' },
                  { n: 3, text: 'Agrega los productos', bold: 'Instagram', rest: 'y', bold2: 'Messenger / Facebook Pages', rest2: 'a tu app.' },
                  { n: 4, text: 'En la sección Webhooks, ingresa la URL:', code: 'https://metabot-ai-platform.onrender.com/api/webhook' },
                  { n: 5, text: 'En Verify Token, usa el token generado arriba:', code: form.verifyToken },
                  { n: 6, text: 'Suscríbete a los eventos:', bold: 'messages, comments, mentions, feed, messaging_postbacks' },
                ].map(({ n, text, link, linkText, rest, bold, rest2, bold2, code }) => (
                  <li key={n} className="flex gap-4">
                    <span className="w-7 h-7 rounded-full bg-purple-500 text-white text-xs font-bold flex items-center justify-center flex-shrink-0">
                      {n}
                    </span>
                    <p className="text-sm text-gray-700 dark:text-gray-300 mt-1">
                      {text}{' '}
                      {link && <a href={link} target="_blank" rel="noopener noreferrer" className="text-purple-600 dark:text-purple-400 underline">{linkText}</a>}
                      {rest && ` ${rest}`}
                      {bold && <strong className="text-gray-900 dark:text-white"> {bold}</strong>}
                      {rest2 && ` ${rest2} `}
                      {bold2 && <strong className="text-gray-900 dark:text-white">{bold2}</strong>}
                      {code && (
                        <code className="ml-1 px-2 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-purple-600 dark:text-purple-400 font-mono text-xs">
                          {code}
                        </code>
                      )}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </Section>
        </div>
      )}

      {/* Save at bottom */}
      <div className="flex justify-end pb-4 pt-2">
        <button
          onClick={handleSave}
          disabled={saveConfig.isPending}
          className={`flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-semibold transition-all shadow-sm ${
            saved ? 'bg-green-500 text-white' : 'bg-purple-500 hover:bg-purple-600 text-white disabled:opacity-50'
          }`}
        >
          {saveConfig.isPending ? (
            <Loader2 size={16} className="animate-spin" />
          ) : saved ? (
            <CheckCircle size={16} />
          ) : (
            <Save size={16} />
          )}
          {saved ? '¡Todo Guardado!' : 'Guardar Todos los Cambios'}
        </button>
      </div>
    </div>
  )
}
