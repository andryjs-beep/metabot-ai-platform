import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Plus,
  Edit3,
  Trash2,
  Eye,
  StickyNote,
  ShoppingBag,
  Loader2,
  AlertTriangle,
  Users,
  GitBranch,
} from 'lucide-react'
import { api } from '../api/client.js'
import Modal from '../components/Modal.jsx'
import StatCard from '../components/StatCard.jsx'

const LEAD_STAGES = ['nuevo', 'contactado', 'calificado', 'propuesta', 'negociacion', 'ganado', 'perdido']
const DOC_TYPES = ['cedula', 'rif', 'pasaporte', 'otro']
const CHANNELS = ['instagram', 'facebook', 'whatsapp', 'web', 'manual', 'api']

const STAGE_LABELS = {
  nuevo: 'Nuevo', contactado: 'Contactado', calificado: 'Calificado',
  propuesta: 'Propuesta', negociacion: 'Negociación', ganado: 'Ganado', perdido: 'Perdido',
}
const DOC_LABELS = { cedula: 'Cédula', rif: 'RIF', pasaporte: 'Pasaporte', otro: 'Otro' }
const CHANNEL_LABELS = {
  instagram: 'Instagram', facebook: 'Facebook', whatsapp: 'WhatsApp',
  web: 'Web', manual: 'Manual', api: 'API',
}
const TIMELINE_LABELS = {
  nota: 'Nota', etapa: 'Etapa', pedido: 'Pedido', mensaje: 'Mensaje', sistema: 'Sistema',
}

const STAGE_COLORS = {
  nuevo: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  contactado: 'bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300',
  calificado: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  propuesta: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300',
  negociacion: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300',
  ganado: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300',
  perdido: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300',
}

const formatMoney = (value) =>
  new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Number(value || 0)
  )

const EMPTY_FORM = {
  name: '', phone: '', phoneAlt: '', email: '', docType: '', docId: '',
  leadStage: 'nuevo', source: 'manual', tags: '', notes: '',
}

export default function CrmCustomers() {
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [leadStage, setLeadStage] = useState('')
  const [viewCustomer, setViewCustomer] = useState(null)
  const [editCustomer, setEditCustomer] = useState(null)
  const [noteTarget, setNoteTarget] = useState(null)
  const [deleteId, setDeleteId] = useState(null)
  const [showAdd, setShowAdd] = useState(false)
  const [formError, setFormError] = useState('')

  const { data, isLoading, isError } = useQuery({
    queryKey: ['crm', page, search, leadStage],
    queryFn: () =>
      api
        .get('/crm/customers', { params: { search, leadStage, page, limit: 15 } })
        .then((r) => r.data),
  })
  const { data: stats } = useQuery({
    queryKey: ['crm-stats'],
    queryFn: () => api.get('/crm/stats').then((r) => r.data?.data ?? {}),
  })
  const { data: detail } = useQuery({
    queryKey: ['crm-customer', viewCustomer?._id],
    queryFn: () => api.get(`/crm/customers/${viewCustomer._id}`).then((r) => r.data?.data ?? {}),
    enabled: Boolean(viewCustomer),
  })

  const customers = Array.isArray(data?.data) ? data.data : []
  const pagination = data?.pagination || { page: 1, limit: 15, total: 0, pages: 1 }

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['crm'] })
    queryClient.invalidateQueries({ queryKey: ['crm-stats'] })
  }

  const createCustomer = useMutation({
    mutationFn: (values) => api.post('/crm/customers', values),
    onSuccess: () => { invalidate(); setShowAdd(false); setFormError('') },
    onError: (error) => setFormError(error?.response?.data?.error || 'No se pudo crear el cliente.'),
  })
  const updateCustomer = useMutation({
    mutationFn: ({ id, ...values }) => api.put(`/crm/customers/${id}`, values),
    onSuccess: () => { invalidate(); setEditCustomer(null); setFormError('') },
    onError: (error) => setFormError(error?.response?.data?.error || 'No se pudo actualizar el cliente.'),
  })
  const deleteCustomer = useMutation({
    mutationFn: (id) => api.delete(`/crm/customers/${id}`),
    onSuccess: () => { invalidate(); setDeleteId(null) },
  })
  const addNote = useMutation({
    mutationFn: ({ id, text }) => api.post(`/crm/customers/${id}/notes`, { text }),
    onSuccess: () => {
      invalidate()
      queryClient.invalidateQueries({ queryKey: ['crm-customer'] })
      setNoteTarget(null)
      setFormError('')
    },
    onError: (error) => setFormError(error?.response?.data?.error || 'No se pudo guardar la nota.'),
  })

  return (
    <div className="p-8 space-y-6 max-w-7xl">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Clientes / CRM</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">{pagination.total} clientes</p>
        </div>
        <button
          onClick={() => { setFormError(''); setShowAdd(true) }}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-500 text-white text-sm font-semibold hover:bg-purple-600 transition-colors shadow-sm"
        >
          <Plus size={16} /> Agregar cliente
        </button>
      </div>

      {isError && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          No se pudieron cargar los clientes. Recarga la página para volver a intentar.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={Users} label="Total" value={stats?.total ?? 0} color="purple" loading={isLoading} />
        <StatCard icon={ShoppingBag} label="Ganados" value={stats?.won ?? 0} color="green" loading={isLoading} />
        <StatCard icon={GitBranch} label="Conversión" value={`${stats?.conversionRate ?? 0}%`} color="orange" loading={isLoading} />
        <StatCard icon={StickyNote} label="Nuevos" value={stats?.byStage?.nuevo ?? 0} color="blue" loading={isLoading} />
      </div>

      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 p-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar nombre, correo o teléfono..."
            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm"
          />
          <select value={leadStage} onChange={(e) => setLeadStage(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
            <option value="">Todas las etapas</option>
            {LEAD_STAGES.map((s) => (
              <option key={s} value={s}>{STAGE_LABELS[s]}</option>
            ))}
          </select>
          <button onClick={() => setPage(1)} className="px-4 py-2 rounded-xl bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400 text-sm font-medium hover:bg-purple-100 dark:hover:bg-purple-900/40 transition-colors">
            Filtrar
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="animate-spin text-purple-500" /></div>
      ) : customers.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 bg-white dark:bg-gray-900 rounded-2xl border border-dashed border-gray-300 dark:border-gray-700">
          <Users size={48} className="text-gray-300 dark:text-gray-600 mb-4" />
          <p className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Sin clientes todavía</p>
          <p className="text-gray-500 dark:text-gray-400 text-sm mb-6">Agrega tu primer cliente al CRM.</p>
          <button onClick={() => { setFormError(''); setShowAdd(true) }} className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-purple-500 text-white text-sm font-semibold hover:bg-purple-600 transition-colors">
            <Plus size={16} /> Agregar primer cliente
          </button>
        </div>
      ) : (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 dark:border-gray-800 text-gray-500 dark:text-gray-400">
                <th className="px-4 py-3 text-left font-medium">Nombre</th>
                <th className="px-4 py-3 text-left font-medium">Teléfono</th>
                <th className="px-4 py-3 text-left font-medium">Etapa</th>
                <th className="px-4 py-3 text-left font-medium">Pedidos</th>
                <th className="px-4 py-3 text-left font-medium">Gastado</th>
                <th className="px-4 py-3 text-right font-medium">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((customer) => (
                <tr key={customer._id} className="border-b border-gray-100 dark:border-gray-800 last:border-0">
                  <td className="px-4 py-3 text-gray-900 dark:text-white font-medium truncate max-w-40">{customer.name}</td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300">{customer.phone || '—'}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${STAGE_COLORS[customer.leadStage] || ''}`}>
                      {STAGE_LABELS[customer.leadStage] || customer.leadStage}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300">{customer.ordersCount ?? 0}</td>
                  <td className="px-4 py-3 text-gray-900 dark:text-white">${formatMoney(customer.totalSpent ?? 0)}</td>
                  <td className="px-4 py-3 text-right flex items-center justify-end gap-1">
                    <button onClick={() => setViewCustomer(customer)} title="Ver" className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-purple-600 dark:hover:text-purple-400 transition-colors"><Eye size={15} /></button>
                    <button onClick={() => { setFormError(''); setEditCustomer(customer) }} title="Editar" className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"><Edit3 size={15} /></button>
                    <button onClick={() => { setFormError(''); setNoteTarget(customer) }} title="Nota" className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-green-600 dark:hover:text-green-400 transition-colors"><StickyNote size={15} /></button>
                    <button onClick={() => setDeleteId(customer._id)} title="Eliminar" className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"><Trash2 size={15} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pagination.pages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 dark:border-gray-800">
              <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-sm disabled:opacity-40">Anterior</button>
              <span className="text-sm text-gray-500 dark:text-gray-400">Página {pagination.page} de {pagination.pages}</span>
              <button disabled={page >= pagination.pages} onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))} className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-sm disabled:opacity-40">Siguiente</button>
            </div>
          )}
        </div>
      )}

      {viewCustomer && (
        <Modal title={viewCustomer.name} onClose={() => setViewCustomer(null)} maxWidth="max-w-2xl">
          <CustomerDetail customer={detail || viewCustomer} onClose={() => setViewCustomer(null)} onNote={() => { setViewCustomer(null); setNoteTarget(viewCustomer) }} />
        </Modal>
      )}

      {noteTarget && (
        <Modal title="Agregar nota" onClose={() => { if (!addNote.isPending) setNoteTarget(null) }} maxWidth="max-w-sm">
          <NoteForm onSubmit={(text) => addNote.mutate({ id: noteTarget._id, text })} loading={addNote.isPending} error={formError} />
        </Modal>
      )}

      {editCustomer && (
        <Modal title="Editar cliente" onClose={() => { if (!updateCustomer.isPending) setEditCustomer(null) }} maxWidth="max-w-lg">
          <CustomerForm initial={editCustomer} onSubmit={(values) => updateCustomer.mutate({ id: editCustomer._id, ...values })} loading={updateCustomer.isPending} error={formError} />
        </Modal>
      )}

      {showAdd && (
        <Modal title="Agregar cliente" onClose={() => { if (!createCustomer.isPending) setShowAdd(false) }} maxWidth="max-w-lg">
          <CustomerForm onSubmit={(values) => createCustomer.mutate(values)} loading={createCustomer.isPending} error={formError} />
        </Modal>
      )}

      {deleteId && (
        <Modal title="Eliminar cliente" onClose={() => setDeleteId(null)} maxWidth="max-w-sm">
          <div className="text-center space-y-4 py-2">
            <div className="w-14 h-14 rounded-full bg-red-100 dark:bg-red-900/20 flex items-center justify-center mx-auto"><AlertTriangle size={24} className="text-red-500" /></div>
            <div>
              <p className="font-semibold text-gray-900 dark:text-white">¿Eliminar este cliente?</p>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">No se puede eliminar si tiene pedidos registrados.</p>
            </div>
            {deleteCustomer.isError && <p className="text-sm text-red-600">{deleteCustomer.error?.response?.data?.error || 'No se pudo eliminar el cliente.'}</p>}
            <div className="flex gap-3">
              <button onClick={() => setDeleteId(null)} className="flex-1 px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">Cancelar</button>
              <button onClick={() => deleteCustomer.mutate(deleteId)} disabled={deleteCustomer.isPending} className="flex-1 px-4 py-2 rounded-xl bg-red-500 text-white text-sm font-medium hover:bg-red-600 transition-colors disabled:opacity-50">
                {deleteCustomer.isPending ? 'Eliminando...' : 'Eliminar'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function CustomerDetail({ customer, onClose, onNote }) {
  const orders = Array.isArray(customer.recentOrders) ? customer.recentOrders : []
  const timeline = Array.isArray(customer.timeline) ? customer.timeline : []
  return (
    <div className="space-y-5 max-h-[70vh] overflow-y-auto pr-1">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        <div>
          <p className="text-gray-500 dark:text-gray-400 text-xs">Teléfono</p>
          <p className="font-medium text-gray-900 dark:text-white">{customer.phone || '—'}</p>
        </div>
        <div>
          <p className="text-gray-500 dark:text-gray-400 text-xs">Correo</p>
          <p className="font-medium text-gray-900 dark:text-white truncate">{customer.email || '—'}</p>
        </div>
        <div>
          <p className="text-gray-500 dark:text-gray-400 text-xs">Documento</p>
          <p className="font-medium text-gray-900 dark:text-white">{customer.docType ? `${DOC_LABELS[customer.docType] || customer.docType} ${customer.docId || ''}` : '—'}</p>
        </div>
        <div>
          <p className="text-gray-500 dark:text-gray-400 text-xs">Etapa</p>
          <p className="font-medium text-gray-900 dark:text-white">{STAGE_LABELS[customer.leadStage] || customer.leadStage}</p>
        </div>
      </div>
      {(customer.channels?.length > 0) && (
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Canales</p>
          <div className="flex flex-wrap gap-2">
            {customer.channels.map((channel, index) => (
              <span key={index} className="text-xs bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 px-2 py-1 rounded-full">{CHANNEL_LABELS[channel.platform] || channel.platform} · {channel.username || channel.userId}</span>
            ))}
          </div>
        </div>
      )}
      {customer.tags?.length > 0 && (
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Etiquetas</p>
          <div className="flex flex-wrap gap-2">
            {customer.tags.map((tag, index) => (
              <span key={index} className="text-xs bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 px-2 py-1 rounded-full">{tag}</span>
            ))}
          </div>
        </div>
      )}
      {customer.notes && (
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Notas del cliente</p>
          <p className="text-xs text-gray-600 dark:text-gray-300 whitespace-pre-wrap">{customer.notes}</p>
        </div>
      )}
      {timeline.length > 0 && (
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Historial</p>
          <ul className="text-xs text-gray-500 dark:text-gray-400 space-y-1">
            {timeline.map((event, index) => (
              <li key={index}>· <span className="font-medium text-gray-700 dark:text-gray-300">{TIMELINE_LABELS[event.type] || event.type}</span> — {event.text}</li>
            ))}
          </ul>
        </div>
      )}
      {orders.length > 0 && (
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Pedidos recientes</p>
          <ul className="text-xs text-gray-500 dark:text-gray-400 space-y-1">
            {orders.map((order) => (
              <li key={order._id}>· {order.orderNumber} · ${formatMoney(order.total)} · {order.status}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex justify-end gap-3 pt-4 border-t border-gray-100 dark:border-gray-800">
        <button onClick={onNote} className="px-4 py-2 rounded-xl bg-green-500 text-white text-sm font-medium hover:bg-green-600 transition-colors">Agregar nota</button>
      </div>
    </div>
  )
}

function NoteForm({ onSubmit, loading, error }) {
  const [text, setText] = useState('')
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(text) }} className="space-y-4">
      {error && <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">{error}</div>}
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="Escribe la nota..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
      <div className="flex justify-end gap-3 pt-2">
        <button type="submit" disabled={loading || !text.trim()} className="flex items-center gap-2 px-5 py-2 rounded-xl bg-purple-500 text-white text-sm font-medium hover:bg-purple-600 transition-colors disabled:opacity-50">
          {loading && <Loader2 size={14} className="animate-spin" />} Guardar nota
        </button>
      </div>
    </form>
  )
}

function CustomerForm({ initial = EMPTY_FORM, onSubmit, loading, error }) {
  const [form, setForm] = useState(() => ({
    ...EMPTY_FORM,
    ...initial,
    tags: Array.isArray(initial.tags) ? initial.tags.join(', ') : initial.tags || '',
  }))
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }))
  const buildValues = () => {
    const values = { ...form }
    values.tags = form.tags.split(',').map((t) => t.trim()).filter(Boolean)
    if (!values.docType) values.docType = ''
    return values
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(buildValues()) }} className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
      {error && <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">{error}</div>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Nombre *</label>
          <input required value={form.name} onChange={(e) => set('name', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Teléfono</label>
          <input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="0412..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Teléfono alternativo</label>
          <input value={form.phoneAlt} onChange={(e) => set('phoneAlt', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Correo</label>
          <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Tipo de documento</label>
          <select value={form.docType} onChange={(e) => set('docType', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
            <option value="">Sin documento</option>
            {DOC_TYPES.map((d) => (
              <option key={d} value={d}>{DOC_LABELS[d]}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Número de documento</label>
          <input value={form.docId} onChange={(e) => set('docId', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Etapa</label>
          <select value={form.leadStage} onChange={(e) => set('leadStage', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
            {LEAD_STAGES.map((s) => (
              <option key={s} value={s}>{STAGE_LABELS[s]}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Origen</label>
          <input value={form.source} onChange={(e) => set('source', e.target.value)} placeholder="manual" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Etiquetas (separadas por coma)</label>
          <input value={form.tags} onChange={(e) => set('tags', e.target.value)} placeholder="vip, frecuente..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Notas</label>
          <textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={3} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
      </div>
      <div className="flex justify-end gap-3 pt-2">
        <button type="submit" disabled={loading} className="flex items-center gap-2 px-5 py-2 rounded-xl bg-purple-500 text-white text-sm font-medium hover:bg-purple-600 transition-colors disabled:opacity-50">
          {loading && <Loader2 size={14} className="animate-spin" />} Guardar
        </button>
      </div>
    </form>
  )
}
