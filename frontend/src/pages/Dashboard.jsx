import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  MessageSquare,
  Inbox,
  ShoppingBag,
  Send,
  CheckCircle,
  AlertCircle,
  Bot,
  Zap,
} from 'lucide-react'
import { api } from '../api/client.js'
import StatCard from '../components/StatCard.jsx'
import ToggleSwitch from '../components/ToggleSwitch.jsx'
import PlatformBadge from '../components/PlatformBadge.jsx'

// Fallback demo data for when the backend is unavailable
const DEMO_STATS = {
  totalComments: 142,
  totalConversations: 38,
  products: 12,
  repliesToday: 27,
}

const DEMO_CONFIG = {
  autoReplyComments: true,
  autoReplyDMs: false,
  aiModel: 'gemini',
  instagramConnected: true,
  facebookConnected: true,
}

const DEMO_ACTIVITY = [
  { id: 1, type: 'comment', platform: 'instagram', user: 'maria_g', text: '¿Tienen disponible en talla M?', time: '2m ago' },
  { id: 2, type: 'dm', platform: 'facebook', user: 'Carlos R.', text: '¿Cuánto cuesta el envío?', time: '5m ago' },
  { id: 3, type: 'comment', platform: 'instagram', user: 'laura_m', text: '¡Me encanta este producto! 😍', time: '12m ago' },
  { id: 4, type: 'dm', platform: 'instagram', user: 'pedro_v', text: 'Hola, ¿hacen envíos internacionales?', time: '18m ago' },
  { id: 5, type: 'comment', platform: 'facebook', user: 'Ana López', text: '¿Tienen en color rojo también?', time: '25m ago' },
]

export default function Dashboard() {
  const queryClient = useQueryClient()

  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ['stats'],
    queryFn: () => api.get('/config/stats').then((r) => r.data?.data ?? r.data),
    placeholderData: DEMO_STATS,
  })

  const { data: config, isLoading: configLoading } = useQuery({
    queryKey: ['config'],
    queryFn: () => api.get('/config').then((r) => r.data?.data ?? r.data),
    placeholderData: DEMO_CONFIG,
  })

  const { data: metaStatus } = useQuery({
    queryKey: ['meta-config'],
    queryFn: () => api.get('/auth/meta-config').then((r) => r.data?.data ?? r.data),
  })

  const { data: activityData, isLoading: activityLoading } = useQuery({
    queryKey: ['recent-activity'],
    queryFn: () => api.get('/config/activity').then((r) => r.data?.data ?? []),
    refetchInterval: 15_000,
  })

  const updateConfig = useMutation({
    mutationFn: (updates) => api.put('/config', updates),
    onMutate: async (updates) => {
      await queryClient.cancelQueries({ queryKey: ['config'] })
      const prev = queryClient.getQueryData(['config'])
      queryClient.setQueryData(['config'], (old) => ({ ...old, ...updates }))
      return { prev }
    },
    onError: (_, __, context) => {
      queryClient.setQueryData(['config'], context.prev)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['config'] }),
  })

  const displayStats = stats || DEMO_STATS
  const displayConfig = config || DEMO_CONFIG
  const instagramConnected = metaStatus
    ? Boolean(metaStatus.instagramAccountId?.configured && metaStatus.pageAccessToken?.configured)
    : displayConfig.instagramConnected
  const facebookConnected = metaStatus
    ? Boolean(metaStatus.pageAccessToken?.configured)
    : displayConfig.facebookConnected

  return (
    <div className="p-8 space-y-8 max-w-7xl">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Dashboard</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-1">
          Overview of your MetaBot AI platform
        </p>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        <StatCard
          icon={MessageSquare}
          label="Total Comments"
          value={displayStats.totalComments}
          color="purple"
          loading={statsLoading}
        />
        <StatCard
          icon={Inbox}
          label="Total Conversations"
          value={displayStats.totalConversations}
          color="blue"
          loading={statsLoading}
        />
        <StatCard
          icon={ShoppingBag}
          label="Products"
          value={displayStats.totalProducts ?? displayStats.products}
          color="orange"
          loading={statsLoading}
        />
        <StatCard
          icon={Send}
          label="Replies Sent Today"
          value={displayStats.repliesToday}
          color="green"
          loading={statsLoading}
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Auto-reply Toggles */}
        <div className="xl:col-span-2 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Automation</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Auto-reply Comments */}
            <div className="bg-white dark:bg-gray-900 rounded-2xl p-5 border border-gray-100 dark:border-gray-800 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-purple-50 dark:bg-purple-900/20 flex items-center justify-center">
                    <MessageSquare size={18} className="text-purple-500" />
                  </div>
                  <div>
                    <p className="font-semibold text-gray-900 dark:text-white text-sm">
                      Auto-reply Comments
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      AI replies to new comments
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={displayConfig.autoReplyComments ?? false}
                  onChange={(val) => updateConfig.mutate({ autoReplyComments: val })}
                  disabled={configLoading}
                />
              </div>
              <div className={`text-xs font-medium px-2 py-1 rounded-lg inline-flex items-center gap-1 ${displayConfig.autoReplyComments ? 'bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400' : 'bg-gray-100 dark:bg-gray-800 text-gray-500'}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${displayConfig.autoReplyComments ? 'bg-green-500' : 'bg-gray-400'}`} />
                {displayConfig.autoReplyComments ? 'Active' : 'Inactive'}
              </div>
            </div>

            {/* Auto-reply DMs */}
            <div className="bg-white dark:bg-gray-900 rounded-2xl p-5 border border-gray-100 dark:border-gray-800 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-900/20 flex items-center justify-center">
                    <Inbox size={18} className="text-blue-500" />
                  </div>
                  <div>
                    <p className="font-semibold text-gray-900 dark:text-white text-sm">
                      Auto-reply DMs
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      AI replies to direct messages
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={displayConfig.autoReplyDMs ?? false}
                  onChange={(val) => updateConfig.mutate({ autoReplyDMs: val })}
                  disabled={configLoading}
                />
              </div>
              <div className={`text-xs font-medium px-2 py-1 rounded-lg inline-flex items-center gap-1 ${displayConfig.autoReplyDMs ? 'bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400' : 'bg-gray-100 dark:bg-gray-800 text-gray-500'}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${displayConfig.autoReplyDMs ? 'bg-green-500' : 'bg-gray-400'}`} />
                {displayConfig.autoReplyDMs ? 'Active' : 'Inactive'}
              </div>
            </div>
          </div>

          {/* Recent Activity */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
            <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
              <h3 className="font-semibold text-gray-900 dark:text-white">Actividad reciente</h3>
              <span className="text-xs text-gray-400">En tiempo real</span>
            </div>
            {activityLoading ? (
              <div className="p-6 text-sm text-gray-400">Cargando actividad...</div>
            ) : !activityData?.length ? (
              <div className="p-6 text-sm text-gray-500 dark:text-gray-400">
                Aún no hay actividad reciente. Cuando lleguen comentarios o mensajes nuevos aparecerán aquí.
              </div>
            ) : (
              <ul className="divide-y divide-gray-50 dark:divide-gray-800">
                {activityData.map((item) => {
                  const timeLabel = item.createdAt
                    ? new Date(item.createdAt).toLocaleString([], {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : ''
                  return (
                    <li
                      key={item.id}
                      className="flex items-start gap-4 px-6 py-3.5 hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
                    >
                      <div className="mt-0.5 w-8 h-8 rounded-full bg-gradient-to-br from-purple-100 to-pink-100 dark:from-purple-900/30 dark:to-pink-900/30 flex items-center justify-center text-sm font-semibold text-purple-600 dark:text-purple-400 flex-shrink-0">
                        {(item.user || 'U')[0].toUpperCase()}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-0.5">
                          <span className="text-sm font-medium text-gray-900 dark:text-white truncate">
                            {item.user}
                          </span>
                          <PlatformBadge platform={item.platform} />
                          <span className="text-[11px] text-gray-400 ml-auto">{timeLabel}</span>
                        </div>
                        <p className="text-sm text-gray-600 dark:text-gray-400 truncate">
                          {item.text}
                        </p>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Right column */}
        <div className="space-y-4">
          {/* Conversion Funnel */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl p-5 border border-gray-100 dark:border-gray-800 shadow-sm space-y-3">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
              Embudo de conversión
            </h3>
            {[
              {
                label: 'Flujos disparados',
                val: displayStats.conversion?.automationTriggers ?? 0,
                cls: 'bg-purple-500',
              },
              {
                label: 'DMs enviados',
                val: displayStats.conversion?.automationDmsSent ?? 0,
                cls: 'bg-blue-500',
              },
              {
                label: 'Clics en catálogo',
                val: displayStats.conversion?.buttonClicks ?? 0,
                cls: 'bg-emerald-500',
              },
            ].map((row) => {
              const max = Math.max(displayStats.conversion?.automationTriggers ?? 0, 1)
              const pct = Math.min(100, Math.round((row.val / max) * 100))
              return (
                <div key={row.label} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-gray-600 dark:text-gray-400">{row.label}</span>
                    <span className="font-semibold text-gray-900 dark:text-white">{row.val}</span>
                  </div>
                  <div className="h-2 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                    <div className={`h-full rounded-full ${row.cls}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )
            })}
          </div>

          {/* AI Model */}
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">AI Model</h2>
          <div className="bg-white dark:bg-gray-900 rounded-2xl p-5 border border-gray-100 dark:border-gray-800 shadow-sm space-y-3">
            <div className="flex items-center gap-2 mb-4">
              <Bot size={18} className="text-purple-500" />
              <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Active Model</span>
            </div>
            {[
              { id: 'gemini', label: 'Google Gemini', sub: 'Gemini 3.5 Flash-Lite', emoji: '✨' },
              { id: 'openai', label: 'OpenAI GPT-4o', sub: 'GPT-4o mini', emoji: '🤖' },
            ].map((m) => (
              <button
                key={m.id}
                onClick={() => updateConfig.mutate({ aiModel: m.id })}
                className={`w-full flex items-center gap-3 p-3 rounded-xl border-2 transition-all text-left ${
                  displayConfig.aiModel === m.id
                    ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/20'
                    : 'border-gray-100 dark:border-gray-800 hover:border-gray-300 dark:hover:border-gray-600'
                }`}
              >
                <span className="text-xl">{m.emoji}</span>
                <div>
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">{m.label}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{m.sub}</p>
                </div>
                {displayConfig.aiModel === m.id && (
                  <CheckCircle size={16} className="ml-auto text-purple-500" />
                )}
              </button>
            ))}
          </div>

          {/* Platform Status */}
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Platforms</h2>
          <div className="bg-white dark:bg-gray-900 rounded-2xl p-5 border border-gray-100 dark:border-gray-800 shadow-sm space-y-3">
            {/* Instagram */}
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-gradient-to-br from-purple-500 via-pink-500 to-orange-400 flex items-center justify-center">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="white">
                  <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
                </svg>
              </div>
              <div className="flex-1">
                <p className="text-sm font-semibold text-gray-900 dark:text-white">Instagram</p>
                <p className="text-xs text-gray-500">Business Account</p>
              </div>
              {instagramConnected ? (
                <CheckCircle size={18} className="text-green-500" />
              ) : (
                <AlertCircle size={18} className="text-red-400" />
              )}
            </div>

            {/* Facebook */}
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-[#1877F2] flex items-center justify-center">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="white">
                  <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
                </svg>
              </div>
              <div className="flex-1">
                <p className="text-sm font-semibold text-gray-900 dark:text-white">Facebook</p>
                <p className="text-xs text-gray-500">Page Connected</p>
              </div>
              {facebookConnected ? (
                <CheckCircle size={18} className="text-green-500" />
              ) : (
                <AlertCircle size={18} className="text-red-400" />
              )}
            </div>

            <div className="mt-2 p-3 bg-green-50 dark:bg-green-900/20 rounded-xl flex items-center gap-2">
              <Zap size={14} className="text-green-500" />
              <span className="text-xs text-green-700 dark:text-green-400 font-medium">
                Webhook active & receiving events
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
