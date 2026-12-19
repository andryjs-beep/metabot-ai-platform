import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  RefreshCw,
  Send,
  Edit3,
  X,
  ChevronDown,
  ChevronUp,
  Bot,
  Filter,
  Loader2,
  MessageCircle,
  Image as ImageIcon,
  User as UserIcon,
} from 'lucide-react'
import { api } from '../api/client.js'
import PlatformBadge from '../components/PlatformBadge.jsx'

const DEMO_COMMENTS = [
  { id: '1', platform: 'instagram', username: 'maria_garcia', text: '¿Tienen disponible en talla M?', postId: '17841400008460056', status: 'pending', aiReply: 'Hola @maria_garcia! 😊 Sí, tenemos talla M disponible. ¿Te gustaría que te enviemos el link directo al producto?', createdAt: '2026-11-29T22:30:00Z' },
  { id: '2', platform: 'facebook', username: 'Carlos Ruiz', text: 'El producto llegó en perfectas condiciones, muy recomendado 👍', postId: 'post_892', status: 'sent', aiReply: '¡Muchas gracias Carlos! Nos alegra que hayas quedado satisfecho. 🙏 Esperamos verte de nuevo pronto.', createdAt: '2026-11-29T21:50:00Z' },
  { id: '3', platform: 'instagram', username: 'laura_m22', text: '¿Cuánto tiempo tarda el envío?', postId: '17841400008460056', status: 'pending', aiReply: 'Hola @laura_m22! ✨ Nuestros envíos tardan entre 3-5 días hábiles. ¿Deseas más información sobre nuestra política de envíos?', createdAt: '2026-11-29T21:00:00Z' },
  { id: '4', platform: 'instagram', username: 'jose_v', text: '¿Aceptan pagos con tarjeta de crédito?', postId: '17841400009120034', status: 'failed', aiReply: null, createdAt: '2026-11-29T20:30:00Z' },
  { id: '5', platform: 'facebook', username: 'Ana López', text: '¿Tienen en color azul también?', postId: 'post_893', status: 'pending', aiReply: '¡Hola Ana! Sí contamos con la versión en azul. Te comparto el link: www.tienda.com/producto-azul 💙', createdAt: '2026-11-29T19:45:00Z' },
  { id: '6', platform: 'instagram', username: 'pedro_sales', text: 'No me llegó el pedido y ya pasaron 10 días', postId: '17841400008460056', status: 'pending', aiReply: 'Hola @pedro_sales, lamentamos mucho lo sucedido. Por favor escríbenos un DM con tu número de pedido para ayudarte inmediatamente. 🙏', createdAt: '2026-11-29T18:00:00Z' },
]

const STATUS_COLORS = {
  pending: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/20 dark:text-yellow-400',
  sent: 'bg-green-100 text-green-700 dark:bg-green-900/20 dark:text-green-400',
  manual: 'bg-blue-100 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400',
  failed: 'bg-red-100 text-red-700 dark:bg-red-900/20 dark:text-red-400',
}

const STATUS_LABELS = {
  pending: 'Sin responder',
  sent: 'Respondido por bot',
  manual: 'Respondido por persona',
  failed: 'Falló el envío',
}

// Shows the image of the post that was commented. New comments already carry
// it; older ones are fetched (and cached) the first time the card is shown.
function PostPreview({ comment }) {
  const [preview, setPreview] = useState({
    thumbnail: comment.postThumbnail || null,
    permalink: comment.postPermalink || null,
  })

  useEffect(() => {
    const id = comment._id
    if (preview.thumbnail || !id || !/^[a-f0-9]{24}$/i.test(String(id))) return undefined
    let cancelled = false
    api
      .get(`/comments/${id}/post-preview`)
      .then((res) => {
        if (!cancelled) setPreview(res.data?.data || {})
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comment._id])

  const box =
    'w-16 h-16 rounded-xl flex-shrink-0 overflow-hidden bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 flex items-center justify-center'

  if (preview.thumbnail) {
    const img = (
      <img src={preview.thumbnail} alt="Publicación comentada" className="w-full h-full object-cover" />
    )
    return preview.permalink ? (
      <a href={preview.permalink} target="_blank" rel="noreferrer" className={box} title="Ver publicación">
        {img}
      </a>
    ) : (
      <div className={box}>{img}</div>
    )
  }

  return (
    <div className={box} title="Imagen de la publicación no disponible">
      <ImageIcon size={18} className="text-gray-400" />
    </div>
  )
}

function CommentCard({ comment, onSendReply, onIgnore, onGenerate }) {
  const commentId = comment._id || comment.id
  const username = comment.userName || comment.username || 'usuario'
  const text = comment.content || comment.text || ''
  const status = comment.replyStatus || comment.status || 'pending'

  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [suggestedReply, setSuggestedReply] = useState(comment.aiReply || '')
  const [editText, setEditText] = useState(comment.aiReply || '')
  const [generating, setGenerating] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [openingChat, setOpeningChat] = useState(false)
  const [chatError, setChatError] = useState('')
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const displayReply = suggestedReply || comment.aiReply
  // Real reason the last send attempt failed (local error, or stored by the API)
  const failureMessage = sendError || (status === 'failed' ? comment.replyError || '' : '')
  const isPermissionError = /permission|pages_manage_engagement|code 10/i.test(failureMessage)

  // Jump to the Messages inbox with this person's chat selected. The backend
  // finds or creates the conversation so it also works if they never wrote.
  const openChat = async () => {
    if (!comment.userId) return
    setOpeningChat(true)
    setChatError('')
    try {
      const res = await api.post('/messages/conversations/resolve', {
        platform: comment.platform,
        userId: comment.userId,
        userName: comment.userName || comment.username || '',
      })
      const conversationId = res.data?.data?._id
      await queryClient.invalidateQueries({ queryKey: ['conversations'] })
      navigate(conversationId ? `/messages?conversation=${conversationId}&platform=${comment.platform}` : '/messages')
    } catch (error) {
      setChatError(
        error?.response?.data?.error || 'No se pudo abrir el chat. Intenta de nuevo.'
      )
    } finally {
      setOpeningChat(false)
    }
  }

  const handleGenerate = async () => {
    setGenerating(true)
    try {
      const suggestion = await onGenerate(commentId)
      if (suggestion) {
        setSuggestedReply(suggestion)
        setEditText(suggestion)
      }
    } finally {
      setGenerating(false)
    }
    setExpanded(true)
  }

  const handleSend = async () => {
    const messageToSend = editing ? editText : (editText || displayReply)
    if (!messageToSend) return
    setSending(true)
    setSendError('')
    try {
      await onSendReply(commentId, messageToSend)
      setEditing(false)
      setExpanded(false)
    } catch (error) {
      setSendError(error?.message || 'No se pudo enviar la respuesta. Intenta de nuevo.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm p-5 space-y-3">
      {/* Top row */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-gradient-to-br from-purple-100 to-pink-100 dark:from-purple-900/30 dark:to-pink-900/30 flex items-center justify-center text-sm font-bold text-purple-600 dark:text-purple-400 flex-shrink-0">
            {username[0].toUpperCase()}
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-gray-900 dark:text-white">
                @{username}
              </span>
              <PlatformBadge platform={comment.platform} />
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[status] || STATUS_COLORS.pending}`}>
                {STATUS_LABELS[status] || status}
              </span>
            </div>
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
              Post: {comment.postId || 'N/A'} · {new Date(comment.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </p>
          </div>
        </div>
      </div>

      {/* Comment text + image of the commented post */}
      <div className="flex items-start gap-3">
        <PostPreview comment={comment} />
        <div className="flex-1 min-w-0 bg-gray-50 dark:bg-gray-800 rounded-xl px-4 py-3">
          <p className="text-sm text-gray-800 dark:text-gray-200">"{text}"</p>
        </div>
      </div>

      {/* Reply already sent: show who replied (bot or a person) and what */}
      {comment.aiReply && (status === 'sent' || status === 'manual') && (
        <div className="rounded-xl border border-green-100 dark:border-green-900/60 bg-green-50 dark:bg-green-900/10 px-4 py-3 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-green-700 dark:text-green-300">
            {status === 'manual' ? <UserIcon size={12} /> : <Bot size={12} />}
            {status === 'manual' ? 'Respondido por una persona' : 'Respondido por el bot'}
            {comment.sentAt && (
              <span className="font-normal text-green-600/80 dark:text-green-400/70">
                · {new Date(comment.sentAt).toLocaleString()}
              </span>
            )}
          </div>
          <p className="text-sm text-gray-800 dark:text-gray-200">{comment.aiReply}</p>
        </div>
      )}

      {/* AI Reply section (only while there is no sent reply yet) */}
      {displayReply && (status === 'pending' || status === 'failed') && (
        <div>
          <button
            onClick={() => setExpanded((e) => !e)}
            className="flex items-center gap-1.5 text-xs text-purple-600 dark:text-purple-400 font-medium hover:text-purple-700 dark:hover:text-purple-300 transition-colors"
          >
            <Bot size={13} />
            AI Suggested Reply
            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
          {expanded && (
            <div className="mt-2">
              {editing ? (
                <textarea
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  rows={3}
                  className="w-full text-sm border border-purple-300 dark:border-purple-700 rounded-xl px-3 py-2 bg-white dark:bg-gray-800 text-gray-900 dark:text-white resize-none focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
              ) : (
                <div className="bg-purple-50 dark:bg-purple-900/20 border border-purple-100 dark:border-purple-800 rounded-xl px-4 py-3">
                  <p className="text-sm text-gray-800 dark:text-gray-200">{displayReply}</p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {!displayReply && (
          <button
            onClick={handleGenerate}
            disabled={generating}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400 text-xs font-medium hover:bg-purple-100 dark:hover:bg-purple-900/40 transition-colors disabled:opacity-50"
          >
            {generating ? <Loader2 size={12} className="animate-spin" /> : <Bot size={12} />}
            Generate AI Reply
          </button>
        )}
        {displayReply && (status === 'pending' || status === 'failed') && (
          <>
            <button
              onClick={handleSend}
              disabled={sending}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-500 text-white text-xs font-medium hover:bg-green-600 transition-colors disabled:opacity-50"
            >
              {sending ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
              Send AI Reply
            </button>
            <button
              onClick={() => { setEditing((e) => !e); setExpanded(true) }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 text-xs font-medium hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors"
            >
              <Edit3 size={12} />
              {editing ? 'Preview' : 'Edit & Send'}
            </button>
            {editing && (
              <button
                onClick={handleSend}
                disabled={sending}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-500 text-white text-xs font-medium hover:bg-green-600 transition-colors disabled:opacity-50"
              >
                {sending ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                Send Edited
              </button>
            )}
          </>
        )}
        {comment.userId && (
          <button
            onClick={openChat}
            disabled={openingChat}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400 text-xs font-medium hover:bg-purple-100 dark:hover:bg-purple-900/40 transition-colors disabled:opacity-50"
          >
            {openingChat ? <Loader2 size={12} className="animate-spin" /> : <MessageCircle size={12} />}
            Abrir chat
          </button>
        )}
        <button
          onClick={() => onIgnore(commentId)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 text-xs font-medium hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors ml-auto"
        >
          <X size={12} />
          Ignore
        </button>
      </div>
      {failureMessage ? (
        <div className="rounded-xl border border-red-100 dark:border-red-900/60 bg-red-50 dark:bg-red-900/10 px-4 py-3 space-y-1">
          <p className="text-xs font-semibold text-red-700 dark:text-red-300">
            No se pudo enviar la respuesta
          </p>
          <p className="text-xs text-red-600 dark:text-red-400 break-words">{failureMessage}</p>
          {isPermissionError && (
            <p className="text-xs text-red-600/80 dark:text-red-400/80">
              Meta rechazó la operación por permisos. Copia tal cual el mensaje de arriba; si
              menciona <span className="font-semibold">pages_manage_engagement</span>, ese permiso
              hay que habilitarlo en developers.facebook.com → App Review → Permissions and
              Features y después volver a conectar la cuenta.
            </p>
          )}
        </div>
      ) : null}
      {chatError && (
        <p className="text-xs text-red-600 dark:text-red-400">{chatError}</p>
      )}
    </div>
  )
}

export default function Comments() {
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState('all')
  const [platformFilter, setPlatformFilter] = useState('all')
  const [page, setPage] = useState(1)

  const { data, isLoading } = useQuery({
    queryKey: ['comments', statusFilter, platformFilter, page],
    queryFn: () => {
      const params = { page }
      if (statusFilter !== 'all') params.status = statusFilter
      if (platformFilter !== 'all') params.platform = platformFilter
      return api.get('/comments', { params }).then((r) => r.data)
    },
    placeholderData: { data: DEMO_COMMENTS, pagination: { total: DEMO_COMMENTS.length, pages: 1 } },
  })

  const comments = data?.data || data?.comments || DEMO_COMMENTS
  const totalPages = data?.pagination?.pages || data?.pages || 1
  const filteredComments = comments.filter((c) => {
    const status = c.replyStatus || c.status
    const statusOk = statusFilter === 'all' || status === statusFilter
    const platformOk = platformFilter === 'all' || c.platform === platformFilter
    return statusOk && platformOk
  })

  const sendReply = async (commentId, replyText) => {
    try {
      await api.put(`/comments/${commentId}/reply`, { message: replyText })
      await queryClient.invalidateQueries({ queryKey: ['comments'] })
    } catch (error) {
      // Never fail silently: the card shows this message to the operator.
      throw new Error(
        error?.response?.data?.error || 'No se pudo enviar la respuesta a Meta. Intenta de nuevo.'
      )
    }
  }

  const ignoreComment = async (commentId) => {
    try {
      await api.delete(`/comments/${commentId}`)
      queryClient.invalidateQueries({ queryKey: ['comments'] })
    } catch { /* use demo state */ }
  }

  const generateReply = async (commentId) => {
    try {
      const res = await api.post(`/comments/${commentId}/ai-reply`)
      return res.data?.data?.suggestion || null
    } catch {
      return null
    }
  }

  return (
    <div className="p-8 space-y-6 max-w-5xl">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Comments</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-1">
          Manage and reply to comments across platforms
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-4 items-center">
        <div className="flex items-center gap-1 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-1">
          {['all', 'pending', 'sent', 'failed'].map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`px-4 py-1.5 rounded-lg text-sm font-medium capitalize transition-colors ${
                statusFilter === s
                  ? 'bg-purple-500 text-white shadow-sm'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-1">
          <Filter size={14} className="text-gray-400 ml-2" />
          {['all', 'instagram', 'facebook'].map((p) => (
            <button
              key={p}
              onClick={() => setPlatformFilter(p)}
              className={`px-4 py-1.5 rounded-lg text-sm font-medium capitalize transition-colors ${
                platformFilter === p
                  ? 'bg-gray-800 dark:bg-white text-white dark:text-gray-900 shadow-sm'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              {p}
            </button>
          ))}
        </div>

        <span className="ml-auto text-sm text-gray-500 dark:text-gray-400">
          {filteredComments.length} comments
        </span>
      </div>

      {/* Comment Cards */}
      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 p-5 animate-pulse">
              <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-1/3 mb-3" />
              <div className="h-12 bg-gray-100 dark:bg-gray-800 rounded-xl" />
            </div>
          ))}
        </div>
      ) : filteredComments.length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800">
          <p className="text-4xl mb-3">💬</p>
          <p className="text-gray-900 dark:text-white font-semibold">No comments found</p>
          <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">Try adjusting your filters</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredComments.map((c) => (
            <CommentCard
              key={c._id || c.id}
              comment={c}
              onSendReply={sendReply}
              onIgnore={ignoreComment}
              onGenerate={generateReply}
            />
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <button
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page === 1}
            className="px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-40 transition-colors"
          >
            Previous
          </button>
          <span className="text-sm text-gray-600 dark:text-gray-400">
            Page {page} of {totalPages}
          </span>
          <button
            onClick={() => setPage((p) => p + 1)}
            disabled={page >= totalPages}
            className="px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-40 transition-colors"
          >
            Next
          </button>
        </div>
      )}
    </div>
  )
}
