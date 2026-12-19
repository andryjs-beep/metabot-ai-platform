import { useEffect, useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Plus,
  Eye,
  Truck,
  GitBranch,
  Loader2,
  ShoppingBag,
  Package,
} from 'lucide-react'
import { api } from '../api/client.js'
import Modal from '../components/Modal.jsx'
import StatCard from '../components/StatCard.jsx'

const ORDER_STATUSES = [
  'nuevo', 'confirmado', 'en_preparacion', 'listo', 'despachado',
  'en_transito', 'en_ruta', 'entregado', 'cancelado', 'devuelto',
]
const PAYMENT_STATUSES = ['pendiente', 'pagado', 'contraentrega', 'rechazado']
const SHIPMENT_STATUSES = [
  'pendiente', 'asignado', 'recogido', 'en_ruta', 'en_transito',
  'entregado', 'novedad', 'devuelto', 'cancelado',
]
const ORDER_CHANNELS = ['instagram', 'facebook', 'whatsapp', 'web', 'manual', 'api']
const DELIVERY_TYPES = ['local', 'nacional']

const ORDER_TRANSITIONS = {
  nuevo: ['confirmado', 'cancelado'],
  confirmado: ['en_preparacion', 'cancelado'],
  en_preparacion: ['listo', 'cancelado'],
  listo: ['despachado', 'entregado', 'cancelado'],
  despachado: ['en_transito', 'en_ruta', 'entregado', 'devuelto', 'cancelado'],
  en_transito: ['entregado', 'devuelto'],
  en_ruta: ['entregado', 'devuelto'],
  entregado: [],
  cancelado: [],
  devuelto: [],
}
const SHIPMENT_TRANSITIONS = {
  pendiente: ['asignado', 'recogido', 'cancelado'],
  asignado: ['recogido', 'en_ruta', 'en_transito', 'entregado', 'novedad', 'cancelado'],
  recogido: ['en_ruta', 'en_transito', 'entregado', 'novedad', 'devuelto'],
  en_ruta: ['entregado', 'novedad', 'devuelto'],
  en_transito: ['entregado', 'novedad', 'devuelto'],
  entregado: [],
  novedad: ['en_ruta', 'en_transito', 'entregado', 'devuelto'],
  devuelto: [],
  cancelado: [],
}

const formatMoney = (value) =>
  new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Number(value || 0)
  )

const STATUS_COLORS = {
  nuevo: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  confirmado: 'bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300',
  en_preparacion: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  listo: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300',
  despachado: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300',
  en_transito: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300',
  en_ruta: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300',
  entregado: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  cancelado: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300',
  devuelto: 'bg-gray-100 text-gray-700 dark:bg-gray-900/30 dark:text-gray-300',
}
const PAYMENT_COLORS = {
  pendiente: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-300',
  pagado: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300',
  contraentrega: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  rechazado: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300',
}

const ORDER_LABELS = {
  nuevo: 'Nuevo', confirmado: 'Confirmado', en_preparacion: 'En preparación',
  listo: 'Listo', despachado: 'Despachado', en_transito: 'En tránsito',
  en_ruta: 'En ruta', entregado: 'Entregado', cancelado: 'Cancelado', devuelto: 'Devuelto',
}
const PAYMENT_LABELS = {
  pendiente: 'Pendiente', pagado: 'Pagado', contraentrega: 'Contra entrega', rechazado: 'Rechazado',
}
const SHIPMENT_LABELS = {
  pendiente: 'Pendiente', asignado: 'Asignado', recogido: 'Recogido', en_ruta: 'En ruta',
  en_transito: 'En tránsito', entregado: 'Entregado', novedad: 'Novedad',
  devuelto: 'Devuelto', cancelado: 'Cancelado',
}
const CHANNEL_LABELS = {
  instagram: 'Instagram', facebook: 'Facebook', whatsapp: 'WhatsApp',
  web: 'Web', manual: 'Manual', api: 'API',
}

export default function Orders() {
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState({ status: '', search: '', from: '', to: '' })
  const [showAdd, setShowAdd] = useState(false)
  const [viewOrder, setViewOrder] = useState(null)
  const [statusTarget, setStatusTarget] = useState(null)
  const [dispatchTarget, setDispatchTarget] = useState(null)
  const [eventTarget, setEventTarget] = useState(null)
  const [formError, setFormError] = useState('')

  const queryKey = ['orders', page, filters]

  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () =>
      api
        .get('/orders', { params: { ...filters, page, limit: 15 } })
        .then((r) => r.data),
  })
  const { data: stats } = useQuery({
    queryKey: ['orders-stats'],
    queryFn: () => api.get('/orders/stats').then((r) => r.data?.data ?? {}),
  })
  const { data: zones } = useQuery({
    queryKey: ['delivery-zones-all'],
    queryFn: () => api.get('/delivery-zones').then((r) => r.data?.data ?? []),
  })
  const { data: products } = useQuery({
    queryKey: ['catalog-all'],
    queryFn: () => api.get('/catalog?all=true').then((r) => r.data?.data ?? []),
  })
  const { data: customers } = useQuery({
    queryKey: ['crm-customers-select'],
    queryFn: () => api.get('/crm/customers?limit=100').then((r) => r.data?.data ?? []),
  })

  const orders = Array.isArray(data?.data) ? data.data : []
  const pagination = data?.pagination || { page: 1, limit: 15, total: 0, pages: 1 }
  const zoneList = Array.isArray(zones) ? zones : []
  const productList = Array.isArray(products) ? products : []
  const customerList = Array.isArray(customers) ? customers : []

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['orders'] })
    queryClient.invalidateQueries({ queryKey: ['orders-stats'] })
    queryClient.invalidateQueries({ queryKey: ['crm'] })
  }

  const changeStatus = useMutation({
    mutationFn: ({ id, status, note, paymentStatus }) =>
      api.post(`/orders/${id}/status`, { status, note, paymentStatus }),
    onSuccess: () => { invalidate(); setStatusTarget(null); setViewOrder(null) },
    onError: (error) => setFormError(error?.response?.data?.error || 'No se pudo cambiar el estado.'),
  })
  const dispatch = useMutation({
    mutationFn: (body) => api.post(`/orders/${dispatchTarget._id}/dispatch`, body),
    onSuccess: () => { invalidate(); setDispatchTarget(null); setViewOrder(null) },
    onError: (error) => setFormError(error?.response?.data?.error || 'No se pudo despachar.'),
  })
  const shipmentEvent = useMutation({
    mutationFn: (body) => api.post(`/orders/${eventTarget._id}/shipment-events`, body),
    onSuccess: () => { invalidate(); setEventTarget(null); setViewOrder(null) },
    onError: (error) => setFormError(error?.response?.data?.error || 'No se pudo registrar el evento.'),
  })
  const createOrder = useMutation({
    mutationFn: (input) => api.post('/orders', { ...input }),
    onSuccess: () => { invalidate(); setShowAdd(false); setFormError('') },
    onError: (error) => setFormError(error?.response?.data?.error || 'No se pudo crear el pedido.'),
  })

  return (
    <div className="p-8 space-y-6 max-w-7xl">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Pedidos</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">{pagination.total} pedidos</p>
        </div>
        <button
          onClick={() => { setFormError(''); setShowAdd(true) }}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-500 text-white text-sm font-semibold hover:bg-purple-600 transition-colors shadow-sm"
        >
          <Plus size={16} /> Crear pedido
        </button>
      </div>

      {isError && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          No se pudieron cargar los pedidos. Recarga la página para volver a intentar.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={Package} label="Total" value={stats?.total ?? 0} color="purple" loading={isLoading} />
        <StatCard icon={Truck} label="Activos" value={stats?.active ?? 0} color="blue" loading={isLoading} />
        <StatCard icon={ShoppingBag} label="Entregados" value={stats?.byStatus?.entregado ?? 0} color="green" loading={isLoading} />
        <StatCard icon={GitBranch} label="Ingresos" value={`$${formatMoney(stats?.revenue ?? 0)}`} color="orange" loading={isLoading} />
      </div>

      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 p-4 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <select
            value={filters.status}
            onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm"
          >
            <option value="">Todos los estados</option>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>{ORDER_LABELS[s]}</option>
            ))}
          </select>
          <input
            value={filters.search}
            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
            placeholder="Buscar cliente o número..."
            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm"
          />
          <input
            type="date"
            value={filters.from}
            onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))}
            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm"
          />
          <input
            type="date"
            value={filters.to}
            onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))}
            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm"
          />
          <button
            onClick={() => setPage(1)}
            className="px-4 py-2 rounded-xl bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400 text-sm font-medium hover:bg-purple-100 dark:hover:bg-purple-900/40 transition-colors"
          >
            Filtrar
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="animate-spin text-purple-500" /></div>
      ) : orders.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 bg-white dark:bg-gray-900 rounded-2xl border border-dashed border-gray-300 dark:border-gray-700">
          <Package size={48} className="text-gray-300 dark:text-gray-600 mb-4" />
          <p className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Sin pedidos todavía</p>
          <p className="text-gray-500 dark:text-gray-400 text-sm mb-6">Crea tu primer pedido desde este botón.</p>
          <button onClick={() => { setFormError(''); setShowAdd(true) }} className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-purple-500 text-white text-sm font-semibold hover:bg-purple-600 transition-colors">
            <Plus size={16} /> Crear primer pedido
          </button>
        </div>
      ) : (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 dark:border-gray-800 text-gray-500 dark:text-gray-400">
                <th className="px-4 py-3 text-left font-medium">Pedido</th>
                <th className="px-4 py-3 text-left font-medium">Cliente</th>
                <th className="px-4 py-3 text-left font-medium">Total</th>
                <th className="px-4 py-3 text-left font-medium">Estado</th>
                <th className="px-4 py-3 text-left font-medium">Pago</th>
                <th className="px-4 py-3 text-left font-medium">Zona</th>
                <th className="px-4 py-3 text-right font-medium">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order._id} className="border-b border-gray-100 dark:border-gray-800 last:border-0">
                  <td className="px-4 py-3 text-gray-900 dark:text-white font-medium">{order.orderNumber}</td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300 truncate max-w-40">{order.customer?.name || '—'}</td>
                  <td className="px-4 py-3 text-gray-900 dark:text-white">
                    {order.currency === 'USD' ? '$' : ''}{formatMoney(order.total)} {order.currency}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[order.status] || ''}`}>
                      {ORDER_LABELS[order.status] || order.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${PAYMENT_COLORS[order.paymentStatus] || ''}`}>
                      {PAYMENT_LABELS[order.paymentStatus] || order.paymentStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300">{order.zoneName || '—'}</td>
                  <td className="px-4 py-3 text-right flex items-center justify-end gap-1">
                    <button onClick={() => setViewOrder(order)} title="Ver detalle" className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-purple-600 dark:hover:text-purple-400 transition-colors">
                      <Eye size={15} />
                    </button>
                    <button
                      onClick={() => { setFormError(''); setStatusTarget(order) }}
                      disabled={ORDER_TRANSITIONS[order.status]?.length === 0}
                      title="Cambiar estado"
                      className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors disabled:opacity-30"
                    >
                      <GitBranch size={15} />
                    </button>
                    <button
                      onClick={() => { setFormError(''); setDispatchTarget(order) }}
                      disabled={order.status !== 'listo' || order.dispatchedAt}
                      title="Despachar"
                      className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-green-600 dark:hover:text-green-400 transition-colors disabled:opacity-30"
                    >
                      <Truck size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pagination.pages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 dark:border-gray-800">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-sm disabled:opacity-40"
              >
                Anterior
              </button>
              <span className="text-sm text-gray-500 dark:text-gray-400">
                Página {pagination.page} de {pagination.pages}
              </span>
              <button
                disabled={page >= pagination.pages}
                onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))}
                className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-sm disabled:opacity-40"
              >
                Siguiente
              </button>
            </div>
          )}
        </div>
      )}

      {viewOrder && <OrderDetail order={viewOrder} onClose={() => setViewOrder(null)} onStatus={() => { setViewOrder(null); setStatusTarget(viewOrder) }} onDispatch={() => { setViewOrder(null); setDispatchTarget(viewOrder) }} onEvent={() => { setViewOrder(null); setEventTarget(viewOrder) }} />}

      {statusTarget && (
        <Modal title="Cambiar estado del pedido" onClose={() => { if (!changeStatus.isPending) setStatusTarget(null) }} maxWidth="max-w-sm">
          <StatusForm order={statusTarget} onSubmit={(values) => changeStatus.mutate({ id: statusTarget._id, ...values })} loading={changeStatus.isPending} error={formError} />
        </Modal>
      )}

      {dispatchTarget && (
        <Modal title="Despachar pedido" onClose={() => { if (!dispatch.isPending) setDispatchTarget(null) }} maxWidth="max-w-md">
          <DispatchForm order={dispatchTarget} onSubmit={(body) => dispatch.mutate(body)} loading={dispatch.isPending} error={formError} />
        </Modal>
      )}

      {eventTarget && (
        <Modal title="Evento de envío" onClose={() => { if (!shipmentEvent.isPending) setEventTarget(null) }} maxWidth="max-w-md">
          <ShipmentEventForm order={eventTarget} onSubmit={(body) => shipmentEvent.mutate(body)} loading={shipmentEvent.isPending} error={formError} />
        </Modal>
      )}

      {showAdd && (
        <Modal title="Crear pedido" onClose={() => { if (!createOrder.isPending) setShowAdd(false) }} maxWidth="max-w-3xl">
          <CreateOrderForm
            zones={zoneList}
            products={productList}
            customers={customerList}
            onSubmit={(input) => createOrder.mutate(input)}
            loading={createOrder.isPending}
            error={formError}
          />
        </Modal>
      )}
    </div>
  )
}

function OrderDetail({ order, onClose, onStatus, onDispatch, onEvent }) {
  return (
    <Modal title={`Pedido ${order.orderNumber}`} onClose={onClose} maxWidth="max-w-2xl">
      <div className="space-y-5 max-h-[70vh] overflow-y-auto pr-1">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
          <div>
            <p className="text-gray-500 dark:text-gray-400 text-xs">Estado</p>
            <p className="font-medium text-gray-900 dark:text-white">{ORDER_LABELS[order.status] || order.status}</p>
          </div>
          <div>
            <p className="text-gray-500 dark:text-gray-400 text-xs">Pago</p>
            <p className="font-medium text-gray-900 dark:text-white">{PAYMENT_LABELS[order.paymentStatus] || order.paymentStatus}</p>
          </div>
          <div>
            <p className="text-gray-500 dark:text-gray-400 text-xs">Canal</p>
            <p className="font-medium text-gray-900 dark:text-white">{CHANNEL_LABELS[order.channel] || order.channel}</p>
          </div>
          <div>
            <p className="text-gray-500 dark:text-gray-400 text-xs">Zona</p>
            <p className="font-medium text-gray-900 dark:text-white">{order.zoneName || '—'}</p>
          </div>
        </div>

        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Cliente</p>
          <div className="bg-gray-50 dark:bg-gray-800/50 rounded-xl p-3 text-sm space-y-1">
            <p className="text-gray-900 dark:text-white">{order.customer?.name || '—'}</p>
            <p className="text-gray-600 dark:text-gray-300">{order.customer?.phone || ''} {order.customer?.email ? `· ${order.customer.email}` : ''}</p>
          </div>
        </div>

        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Ítems</p>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 dark:border-gray-800 text-gray-500 dark:text-gray-400 text-xs">
                <th className="pb-1 text-left font-medium">Producto</th>
                <th className="pb-1 text-left font-medium">Cant.</th>
                <th className="pb-1 text-left font-medium">P. unit.</th>
                <th className="pb-1 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {order.items?.map((item, index) => (
                <tr key={`${item.productId || item.name}-${index}`} className="border-b border-gray-100 dark:border-gray-800 last:border-0 text-sm">
                  <td className="py-2 text-gray-900 dark:text-white">{item.name}{item.customItem ? ' (libre)' : ''}</td>
                  <td className="py-2 text-gray-600 dark:text-gray-300">{item.quantity}</td>
                  <td className="py-2 text-gray-600 dark:text-gray-300">{formatMoney(item.unitPrice)}</td>
                  <td className="py-2 text-right text-gray-900 dark:text-white">{formatMoney(item.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 space-y-1 text-sm">
            <p className="flex justify-between text-gray-600 dark:text-gray-300"><span>Subtotal</span><span>{formatMoney(order.subtotal)}</span></p>
            <p className="flex justify-between text-gray-600 dark:text-gray-300"><span>Envío</span><span>{formatMoney(order.deliveryFee)}</span></p>
            <p className="flex justify-between font-semibold text-gray-900 dark:text-white"><span>Total</span><span>{formatMoney(order.total)} {order.currency}</span></p>
          </div>
        </div>

        {(order.deliveryAddress?.street || order.deliveryAddress?.sector || order.deliveryAddress?.city) && (
          <div>
            <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Dirección de entrega</p>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {[order.deliveryAddress?.street, order.deliveryAddress?.sector, order.deliveryAddress?.municipality, order.deliveryAddress?.city, order.deliveryAddress?.state].filter(Boolean).join(', ')}
            </p>
            {(order.deliveryAddress?.reference || order.deliveryAddress?.agency) && (
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{order.deliveryAddress.reference} {order.deliveryAddress.agency}</p>
            )}
          </div>
        )}

        {order.shipment?.events?.length > 0 && (
          <div>
            <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Envío</p>
            <div className="space-y-2">
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Transportista: {order.shipment.carrier || '—'} · Guía: {order.shipment.trackingNumber || '—'}
                {order.shipment.trackingUrl && <a href={order.shipment.trackingUrl} target="_blank" rel="noopener noreferrer" className="ml-2 text-purple-500 underline">Ver rastreo</a>}
              </p>
              <p className="text-xs font-medium text-gray-900 dark:text-white">Estado del envío: {SHIPMENT_LABELS[order.shipment.status] || order.shipment.status}</p>
              <ul className="text-xs text-gray-500 dark:text-gray-400 space-y-1">
                {order.shipment.events.map((event, index) => (
                  <li key={index}>· {SHIPMENT_LABELS[event.status] || event.status} — {event.note || ''}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {order.statusHistory?.length > 0 && (
          <div>
            <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Historial</p>
            <ul className="text-xs text-gray-500 dark:text-gray-400 space-y-1">
              {order.statusHistory.map((event, index) => (
                <li key={index}>· {ORDER_LABELS[event.status] || event.status} {event.note ? `— ${event.note}` : ''}</li>
              ))}
            </ul>
          </div>
        )}

        {order.notes && (
          <div>
            <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Notas</p>
            <p className="text-xs text-gray-600 dark:text-gray-300 whitespace-pre-wrap">{order.notes}</p>
          </div>
        )}

        <div className="flex flex-wrap gap-2 pt-4 border-t border-gray-100 dark:border-gray-800">
          <button onClick={onStatus} disabled={ORDER_TRANSITIONS[order.status]?.length === 0} className="px-4 py-2 rounded-xl bg-blue-500 text-white text-sm font-medium hover:bg-blue-600 transition-colors disabled:opacity-40">
            Cambiar estado
          </button>
          <button onClick={onDispatch} disabled={order.status !== 'listo' || order.dispatchedAt} className="px-4 py-2 rounded-xl bg-green-500 text-white text-sm font-medium hover:bg-green-600 transition-colors disabled:opacity-40">
            Despachar
          </button>
          <button onClick={onEvent} disabled={!order.dispatchedAt} className="px-4 py-2 rounded-xl bg-purple-500 text-white text-sm font-medium hover:bg-purple-600 transition-colors disabled:opacity-40">
            Evento de envío
          </button>
        </div>
      </div>
    </Modal>
  )
}

function StatusForm({ order, onSubmit, loading, error }) {
  const [status, setStatus] = useState('')
  const [note, setNote] = useState('')
  const [paymentStatus, setPaymentStatus] = useState('')
  const allowed = ORDER_TRANSITIONS[order.status] || []
  useEffect(() => {
    if (allowed.length) setStatus(allowed[0])
  }, [order])
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit({ status, note, paymentStatus: paymentStatus || undefined }) }} className="space-y-4">
      {error && <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">{error}</div>}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Estado</label>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
          {allowed.map((s) => (
            <option key={s} value={s}>{ORDER_LABELS[s]}</option>
          ))}
        </select>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Desde «{ORDER_LABELS[order.status]}» puedes ir a: {allowed.map((s) => ORDER_LABELS[s]).join(', ')}</p>
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Nota (opcional)</label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Estado de pago (opcional)</label>
        <select value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
          <option value="">Sin cambio</option>
          {PAYMENT_STATUSES.map((s) => (
            <option key={s} value={s}>{PAYMENT_LABELS[s]}</option>
          ))}
        </select>
      </div>
      <div className="flex justify-end gap-3 pt-2">
        <button type="submit" disabled={loading} className="flex items-center gap-2 px-5 py-2 rounded-xl bg-purple-500 text-white text-sm font-medium hover:bg-purple-600 transition-colors disabled:opacity-50">
          {loading && <Loader2 size={14} className="animate-spin" />} Guardar
        </button>
      </div>
    </form>
  )
}

function DispatchForm({ order, onSubmit, loading, error }) {
  const [mode, setMode] = useState(order.deliveryType || 'local')
  const [carrier, setCarrier] = useState('')
  const [driverName, setDriverName] = useState('')
  const [driverPhone, setDriverPhone] = useState('')
  const [driverVehicle, setDriverVehicle] = useState('')
  const [trackingNumber, setTrackingNumber] = useState('')
  const [trackingUrl, setTrackingUrl] = useState('')
  const [note, setNote] = useState('')
  const local = mode === 'local'
  return (
    <form onSubmit={(e) => {
      e.preventDefault()
      const body = {
        mode,
        carrier: local ? '' : carrier,
        driver: local ? { name: driverName, phone: driverPhone, vehicle: driverVehicle } : null,
        trackingNumber: local ? '' : trackingNumber,
        trackingUrl: local ? '' : trackingUrl,
        note,
      }
      onSubmit(body)
    }} className="space-y-4">
      {error && <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">{error}</div>}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Modo de despacho</label>
        <select value={mode} onChange={(e) => setMode(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
          {DELIVERY_TYPES.map((t) => (
            <option key={t} value={t}>{t === 'local' ? 'Motorizado local' : 'Transportadora nacional'}</option>
          ))}
        </select>
        <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">El modo debe coincidir con el tipo de entrega del pedido ({order.deliveryType}).</p>
      </div>
      {local ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Nombre del motorizado *</label>
            <input value={driverName} onChange={(e) => setDriverName(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Teléfono del motorizado *</label>
            <input value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} placeholder="0412..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Vehículo (opcional)</label>
            <input value={driverVehicle} onChange={(e) => setDriverVehicle(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Transportadora *</label>
            <input value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder="Zoom, MRW, Tealca..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Número de guía *</label>
            <input value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">URL de rastreo (opcional)</label>
            <input value={trackingUrl} onChange={(e) => setTrackingUrl(e.target.value)} placeholder="https://..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          </div>
        </div>
      )}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Nota (opcional)</label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
      </div>
      <div className="flex justify-end gap-3 pt-2">
        <button type="submit" disabled={loading} className="flex items-center gap-2 px-5 py-2 rounded-xl bg-purple-500 text-white text-sm font-medium hover:bg-purple-600 transition-colors disabled:opacity-50">
          {loading && <Loader2 size={14} className="animate-spin" />} Despachar
        </button>
      </div>
    </form>
  )
}

function ShipmentEventForm({ order, onSubmit, loading, error }) {
  const current = order.shipment?.status || 'pendiente'
  const allowed = SHIPMENT_TRANSITIONS[current] || []
  const [status, setStatus] = useState('')
  const [note, setNote] = useState('')
  const [carrier, setCarrier] = useState(order.shipment?.carrier || '')
  const [trackingNumber, setTrackingNumber] = useState(order.shipment?.trackingNumber || '')
  const [trackingUrl, setTrackingUrl] = useState(order.shipment?.trackingUrl || '')
  useEffect(() => {
    if (allowed.length) setStatus(allowed[0])
  }, [order])
  return (
    <form onSubmit={(e) => {
      e.preventDefault()
      onSubmit({ status, note, carrier, trackingNumber, trackingUrl })
    }} className="space-y-4">
      {error && <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">{error}</div>}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Estado del envío</label>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
          {allowed.map((s) => (
            <option key={s} value={s}>{SHIPMENT_LABELS[s]}</option>
          ))}
        </select>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Desde «{SHIPMENT_LABELS[current]}» puedes ir a: {allowed.map((s) => SHIPMENT_LABELS[s]).join(', ')}</p>
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Nota (opcional)</label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Transportista</label>
          <input value={carrier} onChange={(e) => setCarrier(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Guía</label>
          <input value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">URL rastreo</label>
          <input value={trackingUrl} onChange={(e) => setTrackingUrl(e.target.value)} placeholder="https://..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
      </div>
      <div className="flex justify-end gap-3 pt-2">
        <button type="submit" disabled={loading} className="flex items-center gap-2 px-5 py-2 rounded-xl bg-purple-500 text-white text-sm font-medium hover:bg-purple-600 transition-colors disabled:opacity-50">
          {loading && <Loader2 size={14} className="animate-spin" />} Registrar
        </button>
      </div>
    </form>
  )
}

const EMPTY_ITEM = { productId: '', quantity: 1, custom: false, name: '', unitPrice: '', currency: 'USD' }

function CreateOrderForm({ zones, products, customers, onSubmit, loading, error }) {
  const [customerMode, setCustomerMode] = useState('new')
  const [customerId, setCustomerId] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [zoneId, setZoneId] = useState('')
  const [channel, setChannel] = useState('manual')
  const [paymentMethod, setPaymentMethod] = useState('')
  const [paymentStatus, setPaymentStatus] = useState('pendiente')
  const [paymentReference, setPaymentReference] = useState('')
  const [items, setItems] = useState([{ ...EMPTY_ITEM }])
  const [address, setAddress] = useState({ state: '', city: '', municipality: '', sector: '', street: '', reference: '', agency: '' })
  const [notes, setNotes] = useState('')

  const selectedZone = zones.find((z) => z._id === zoneId) || null
  const catalogOptions = products.filter((p) => p.isActive !== false)

  const addItem = () => setItems((current) => [...current, { ...EMPTY_ITEM }])
  const removeItem = (index) => setItems((current) => current.filter((_, i) => i !== index))
  const updateItem = (index, patch) =>
    setItems((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)))

  const buildInput = () => {
    const orderItems = items.map((item) => {
      if (item.custom) {
        return {
          customItem: true,
          name: item.name,
          quantity: Number(item.quantity) || 1,
          unitPrice: Number(String(item.unitPrice).replace(',', '.')) || 0,
          currency: item.currency || 'USD',
        }
      }
      return { productId: item.productId, quantity: Number(item.quantity) || 1 }
    })
    const customer = customerMode === 'new'
      ? { name: customerName, phone: customerPhone, email: customerEmail || undefined }
      : {}
    const input = {
      items: orderItems,
      zoneId: zoneId || undefined,
      channel,
      paymentMethod: paymentMethod || undefined,
      paymentStatus,
      paymentReference: paymentReference || undefined,
      deliveryAddress: address,
      notes: notes || undefined,
      customer,
    }
    if (customerMode === 'existing') input.customerId = customerId || undefined
    return input
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(buildInput()) }} className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
      {error && <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">{error}</div>}

      <div>
        <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Cliente</p>
        <div className="flex gap-4 mb-3">
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input type="radio" checked={customerMode === 'new'} onChange={() => setCustomerMode('new')} />
            Nuevo
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input type="radio" checked={customerMode === 'existing'} onChange={() => setCustomerMode('existing')} />
            Existente
          </label>
        </div>
        {customerMode === 'new' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Nombre *" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
            <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="Teléfono * 0412..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
            <input value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} placeholder="Correo (opcional)" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          </div>
        ) : (
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
            <option value="">Selecciona un cliente</option>
            {customers.map((c) => (
              <option key={c._id} value={c._id}>{c.name} {c.phone ? `· ${c.phone}` : ''}</option>
            ))}
          </select>
        )}
      </div>

      <div>
        <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Ítems</p>
        <div className="space-y-3">
          {items.map((item, index) => (
            <div key={index} className="grid grid-cols-12 gap-2 items-start">
              {item.custom ? (
                <>
                  <input value={item.name} onChange={(e) => updateItem(index, { name: e.target.value })} placeholder="Nombre del ítem libre *" className="col-span-4 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
                  <input value={item.unitPrice} onChange={(e) => updateItem(index, { unitPrice: e.target.value })} placeholder="Precio unitario *" className="col-span-3 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
                </>
              ) : (
                <select value={item.productId} onChange={(e) => updateItem(index, { productId: e.target.value })} className="col-span-4 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
                  <option value="">Producto *</option>
                  {catalogOptions.map((p) => (
                    <option key={p._id} value={p._id}>{p.name}</option>
                  ))}
                </select>
              )}
              <input type="number" min="1" value={item.quantity} onChange={(e) => updateItem(index, { quantity: e.target.value })} className="col-span-2 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
              <label className="col-span-2 flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300 self-center">
                <input type="checkbox" checked={item.custom} onChange={(e) => updateItem(index, { custom: e.target.checked, productId: '', name: '', unitPrice: '' })} />
                Libre
              </label>
              <button type="button" onClick={() => removeItem(index)} disabled={items.length === 1} className="col-span-1 p-2 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-500 hover:text-red-600 disabled:opacity-30">
                ✕
              </button>
            </div>
          ))}
        </div>
        <button type="button" onClick={addItem} className="mt-2 text-sm text-purple-600 dark:text-purple-400 hover:underline">+ Agregar otro ítem</button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Zona de entrega *</label>
          <select value={zoneId} onChange={(e) => setZoneId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
            <option value="">Selecciona zona</option>
            {zones.map((z) => (
              <option key={z._id} value={z._id}>{z.name}</option>
            ))}
          </select>
          {selectedZone?.needsConfig && (
            <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">Esta zona aún no tiene tarifa configurada. Configúrala en Zonas.</p>
          )}
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Canal</label>
          <select value={channel} onChange={(e) => setChannel(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
            {ORDER_CHANNELS.map((c) => (
              <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Método de pago (opcional)</label>
          <input value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} placeholder="Efectivo, transferencia..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Estado de pago</label>
          <select value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
            {PAYMENT_STATUSES.map((s) => (
              <option key={s} value={s}>{PAYMENT_LABELS[s]}</option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Referencia de pago (opcional)</label>
          <input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
      </div>

      <div>
        <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">Dirección de entrega</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input value={address.state} onChange={(e) => setAddress((a) => ({ ...a, state: e.target.value }))} placeholder="Estado" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          <input value={address.city} onChange={(e) => setAddress((a) => ({ ...a, city: e.target.value }))} placeholder="Ciudad" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          <input value={address.municipality} onChange={(e) => setAddress((a) => ({ ...a, municipality: e.target.value }))} placeholder="Municipio" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          <input value={address.sector} onChange={(e) => setAddress((a) => ({ ...a, sector: e.target.value }))} placeholder="Sector" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          <input value={address.street} onChange={(e) => setAddress((a) => ({ ...a, street: e.target.value }))} placeholder="Calle/avenida" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          <input value={address.reference} onChange={(e) => setAddress((a) => ({ ...a, reference: e.target.value }))} placeholder="Referencia" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          <input value={address.agency} onChange={(e) => setAddress((a) => ({ ...a, agency: e.target.value }))} placeholder="Agencia (MRW/Tealca...)" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Notas (opcional)</label>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
      </div>

      <div className="flex justify-end gap-3 pt-2">
        <button type="submit" disabled={loading} className="flex items-center gap-2 px-5 py-2 rounded-xl bg-purple-500 text-white text-sm font-medium hover:bg-purple-600 transition-colors disabled:opacity-50">
          {loading && <Loader2 size={14} className="animate-spin" />} Crear pedido
        </button>
      </div>
    </form>
  )
}
