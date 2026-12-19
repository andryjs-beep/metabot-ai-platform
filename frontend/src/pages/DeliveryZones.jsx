import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  MapPin,
  Plus,
  Edit3,
  Trash2,
  Truck,
  Calculator,
  Loader2,
  AlertTriangle,
} from 'lucide-react'
import { api } from '../api/client.js'
import Modal from '../components/Modal.jsx'
import ToggleSwitch from '../components/ToggleSwitch.jsx'

const DELIVERY_TYPES = ['local', 'nacional']
const TYPE_LABELS = { local: 'Local (motorizado)', nacional: 'Nacional (transportadora)' }

const formatMoney = (value) =>
  new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Number(value || 0)
  )

export default function DeliveryZones() {
  const queryClient = useQueryClient()
  const [editZone, setEditZone] = useState(null)
  const [deleteId, setDeleteId] = useState(null)
  const [showAdd, setShowAdd] = useState(false)
  const [quoteZone, setQuoteZone] = useState(null)
  const [formError, setFormError] = useState('')

  const { data, isLoading, isError } = useQuery({
    queryKey: ['delivery-zones'],
    queryFn: () => api.get('/delivery-zones?includeInactive=true').then((r) => r.data?.data ?? []),
  })
  const zones = Array.isArray(data) ? data : []

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['delivery-zones'] })

  const updateZone = useMutation({
    mutationFn: ({ id, values }) => api.put(`/delivery-zones/${id}`, values),
    onSuccess: () => { invalidate(); setEditZone(null); setFormError('') },
    onError: (error) => setFormError(error?.response?.data?.error || 'No se pudo guardar la zona.'),
  })
  const createZone = useMutation({
    mutationFn: (values) => api.post('/delivery-zones', values),
    onSuccess: () => { invalidate(); setShowAdd(false); setFormError('') },
    onError: (error) => setFormError(error?.response?.data?.error || 'No se pudo crear la zona.'),
  })
  const deleteZone = useMutation({
    mutationFn: (id) => api.delete(`/delivery-zones/${id}`),
    onSuccess: () => { invalidate(); setDeleteId(null) },
  })

  return (
    <div className="p-8 space-y-6 max-w-7xl">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Zonas de entrega</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">{zones.length} zonas · Configura aquí las tarifas reales de Maracaibo, San Francisco y Nacional</p>
        </div>
        <button
          onClick={() => { setFormError(''); setShowAdd(true) }}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-500 text-white text-sm font-semibold hover:bg-purple-600 transition-colors shadow-sm"
        >
          <Plus size={16} /> Crear zona
        </button>
      </div>

      {isError && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          No se pudieron cargar las zonas. Recarga la página para volver a intentar.
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="animate-spin text-purple-500" /></div>
      ) : zones.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 bg-white dark:bg-gray-900 rounded-2xl border border-dashed border-gray-300 dark:border-gray-700">
          <MapPin size={48} className="text-gray-300 dark:text-gray-600 mb-4" />
          <p className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Sin zonas de entrega</p>
          <p className="text-gray-500 dark:text-gray-400 text-sm mb-6">Crea tu primera zona para cotizar envíos.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {zones.map((zone) => (
            <div key={zone._id} className={`bg-white dark:bg-gray-900 rounded-2xl border shadow-sm overflow-hidden transition-all hover:shadow-md ${zone.active === false ? 'border-gray-200 dark:border-gray-700 opacity-60' : 'border-gray-100 dark:border-gray-800'}`}>
              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-gray-900 dark:text-white">{zone.name}</h3>
                  {zone.needsConfig && (
                    <span className="text-xs font-medium bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded-full">Sin tarifa</span>
                  )}
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">{TYPE_LABELS[zone.type] || zone.type} · {zone.currency}</p>
                {(zone.coverage || zone.municipalities?.length > 0) && (
                  <p className="text-xs text-gray-600 dark:text-gray-300 line-clamp-2">{zone.coverage || zone.municipalities.join(', ')}</p>
                )}
                <div className="text-sm">
                  <p className="text-gray-900 dark:text-white font-bold">{zone.fee === 0 && !zone.needsConfig ? 'Envío gratis' : `$${formatMoney(zone.fee)}`}</p>
                  {zone.freeFromAmount !== null && zone.freeFromAmount !== undefined && (
                    <p className="text-xs text-gray-500 dark:text-gray-400">Gratis desde ${formatMoney(zone.freeFromAmount)}</p>
                  )}
                  <p className="text-xs text-gray-500 dark:text-gray-400">Entrega en {zone.etaMinDays}-{zone.etaMaxDays} días</p>
                  {zone.carriers?.length > 0 && <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{zone.carriers.join(', ')}</p>}
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-gray-100 dark:border-gray-800">
                  <ToggleSwitch checked={zone.active !== false} onChange={() => {
                    updateZone.mutate({ id: zone._id, values: { active: !(zone.active !== false) } })
                  }} />
                  <div className="flex gap-1">
                    <button onClick={() => { setFormError(''); setQuoteZone(zone) }} title="Cotizar" className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-purple-600 dark:hover:text-purple-400 transition-colors"><Calculator size={15} /></button>
                    <button onClick={() => { setFormError(''); setEditZone(zone) }} title="Editar" className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"><Edit3 size={15} /></button>
                    <button onClick={() => setDeleteId(zone._id)} title="Eliminar" className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"><Trash2 size={15} /></button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {editZone && (
        <Modal title="Editar zona" onClose={() => { if (!updateZone.isPending) setEditZone(null) }} maxWidth="max-w-lg">
          <ZoneForm initial={editZone} onSubmit={(values) => updateZone.mutate({ id: editZone._id, values })} loading={updateZone.isPending} error={formError} />
        </Modal>
      )}

      {showAdd && (
        <Modal title="Crear zona" onClose={() => { if (!createZone.isPending) setShowAdd(false) }} maxWidth="max-w-lg">
          <ZoneForm onSubmit={(values) => createZone.mutate(values)} loading={createZone.isPending} error={formError} />
        </Modal>
      )}

      {quoteZone && (
        <Modal title={`Cotizar envío — ${quoteZone.name}`} onClose={() => setQuoteZone(null)} maxWidth="max-w-sm">
          <QuoteForm zone={quoteZone} />
        </Modal>
      )}

      {deleteId && (
        <Modal title="Eliminar zona" onClose={() => setDeleteId(null)} maxWidth="max-w-sm">
          <div className="text-center space-y-4 py-2">
            <div className="w-14 h-14 rounded-full bg-red-100 dark:bg-red-900/20 flex items-center justify-center mx-auto"><AlertTriangle size={24} className="text-red-500" /></div>
            <div>
              <p className="font-semibold text-gray-900 dark:text-white">¿Eliminar esta zona?</p>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">No se puede eliminar si tiene pedidos abiertos. Desactívala en su lugar.</p>
            </div>
            {deleteZone.isError && <p className="text-sm text-red-600">{deleteZone.error?.response?.data?.error || 'No se pudo eliminar la zona.'}</p>}
            <div className="flex gap-3">
              <button onClick={() => setDeleteId(null)} className="flex-1 px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">Cancelar</button>
              <button onClick={() => deleteZone.mutate(deleteId)} disabled={deleteZone.isPending} className="flex-1 px-4 py-2 rounded-xl bg-red-500 text-white text-sm font-medium hover:bg-red-600 transition-colors disabled:opacity-50">
                {deleteZone.isPending ? 'Eliminando...' : 'Eliminar'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

const EMPTY_ZONE = {
  name: '', type: 'local', fee: '', currency: 'USD', freeFromAmount: '',
  etaMinDays: '', etaMaxDays: '', coverage: '', municipalities: '', carriers: '', notes: '',
}

function ZoneForm({ initial = EMPTY_ZONE, onSubmit, loading, error }) {
  const [form, setForm] = useState(() => ({
    ...EMPTY_ZONE,
    ...initial,
    fee: initial.fee ?? '',
    freeFromAmount: initial.freeFromAmount ?? '',
    etaMinDays: initial.etaMinDays ?? '',
    etaMaxDays: initial.etaMaxDays ?? '',
    municipalities: Array.isArray(initial.municipalities) ? initial.municipalities.join(', ') : initial.municipalities || '',
    carriers: Array.isArray(initial.carriers) ? initial.carriers.join(', ') : initial.carriers || '',
  }))
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }))
  const buildValues = () => {
    const values = { ...form }
    values.fee = form.fee === '' ? 0 : Number(String(form.fee).replace(',', '.'))
    values.freeFromAmount = form.freeFromAmount === '' ? null : Number(String(form.freeFromAmount).replace(',', '.'))
    values.etaMinDays = form.etaMinDays === '' ? 0 : Number(form.etaMinDays)
    values.etaMaxDays = form.etaMaxDays === '' ? 0 : Number(form.etaMaxDays)
    values.municipalities = form.municipalities.split(',').map((t) => t.trim()).filter(Boolean)
    values.carriers = form.carriers.split(',').map((t) => t.trim()).filter(Boolean)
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
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Tipo</label>
          <select value={form.type} onChange={(e) => set('type', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm">
            {DELIVERY_TYPES.map((t) => (
              <option key={t} value={t}>{TYPE_LABELS[t]}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Moneda</label>
          <input value={form.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} placeholder="USD" maxLength={3} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Tarifa de envío</label>
          <input value={form.fee} onChange={(e) => set('fee', e.target.value)} placeholder="0 = gratis" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Gratis desde (dejar vacío = nunca)</label>
          <input value={form.freeFromAmount} onChange={(e) => set('freeFromAmount', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Días mínimos de entrega</label>
          <input type="number" min="0" value={form.etaMinDays} onChange={(e) => set('etaMinDays', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Días máximos de entrega</label>
          <input type="number" min="0" value={form.etaMaxDays} onChange={(e) => set('etaMaxDays', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Cobertura</label>
          <textarea value={form.coverage} onChange={(e) => set('coverage', e.target.value)} rows={2} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Municipios (separados por coma)</label>
          <input value={form.municipalities} onChange={(e) => set('municipalities', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Transportistas (separados por coma)</label>
          <input value={form.carriers} onChange={(e) => set('carriers', e.target.value)} placeholder="Zoom, MRW, Tealca..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Notas</label>
          <textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        </div>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">Al guardar tarifas, cobertura o transportistas la zona queda configurada y lista para crear pedidos.</p>
      <div className="flex justify-end gap-3 pt-2">
        <button type="submit" disabled={loading} className="flex items-center gap-2 px-5 py-2 rounded-xl bg-purple-500 text-white text-sm font-medium hover:bg-purple-600 transition-colors disabled:opacity-50">
          {loading && <Loader2 size={14} className="animate-spin" />} Guardar
        </button>
      </div>
    </form>
  )
}

function QuoteForm({ zone }) {
  const [subtotal, setSubtotal] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const quote = async () => {
    setLoading(true)
    setError('')
    try {
      const value = Number(String(subtotal).replace(',', '.')) || 0
      const response = await api.post('/delivery-zones/quote', { zoneId: zone._id, subtotal: value })
      setResult(response.data?.data ?? null)
    } catch (err) {
      setError(err?.response?.data?.error || 'No se pudo cotizar.')
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className="space-y-4">
      {error && <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">{error}</div>}
      <input value={subtotal} onChange={(e) => setSubtotal(e.target.value)} placeholder="Subtotal del pedido" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
      <button onClick={quote} disabled={loading} className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-purple-500 text-white text-sm font-medium hover:bg-purple-600 transition-colors disabled:opacity-50">
        {loading && <Loader2 size={14} className="animate-spin" />} Cotizar
      </button>
      {result && (
        <div className="bg-gray-50 dark:bg-gray-800/50 rounded-xl p-4 text-sm space-y-2">
          <p className="flex justify-between text-gray-600 dark:text-gray-300"><span>Subtotal</span><span>${formatMoney(result.subtotal)}</span></p>
          <p className="flex justify-between text-gray-600 dark:text-gray-300"><span>Envío</span><span>${formatMoney(result.deliveryFee)}{result.freeShippingApplied ? ' (gratis)' : ''}</span></p>
          <p className="flex justify-between font-semibold text-gray-900 dark:text-white"><span>Total</span><span>${formatMoney(result.total)} {result.currency}</span></p>
          <p className="text-xs text-gray-500 dark:text-gray-400">Entrega en {result.etaMinDays}-{result.etaMaxDays} días {result.carriers?.length ? `· ${result.carriers.join(', ')}` : ''}</p>
        </div>
      )}
    </div>
  )
}
