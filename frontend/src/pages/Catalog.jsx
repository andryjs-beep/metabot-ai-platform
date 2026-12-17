import { useEffect, useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Plus,
  Edit3,
  Trash2,
  ExternalLink,
  ShoppingBag,
  Loader2,
  AlertTriangle,
  ImagePlus,
  X,
} from 'lucide-react'
import { api } from '../api/client.js'
import Modal from '../components/Modal.jsx'
import ToggleSwitch from '../components/ToggleSwitch.jsx'

const EMPTY_FORM = {
  name: '',
  description: '',
  price: '',
  currency: 'USD',
  category: '',
  link: '',
}
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

const formatMoney = (value, currency = 'USD') =>
  new Intl.NumberFormat(currency === 'USD' ? 'en-US' : 'es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)

const toFormData = (values) => {
  const data = new FormData()
  for (const field of ['name', 'description', 'price', 'currency', 'category', 'link']) {
    if (values[field] !== undefined && values[field] !== null) {
      data.append(field, String(values[field]))
    }
  }
  if (values.imageFile) data.append('image', values.imageFile)
  return data
}

function ProductForm({ initial = EMPTY_FORM, onSubmit, loading, error, exchangeRateBs = 0 }) {
  const [form, setForm] = useState(() => ({
    ...EMPTY_FORM,
    ...initial,
    price: initial.price ?? '',
    currency: initial.currency || 'USD',
  }))
  const [imageFile, setImageFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState(initial.imageUrl || '')
  const [imageError, setImageError] = useState('')

  useEffect(() => {
    if (!imageFile) {
      setPreviewUrl(initial.imageUrl || '')
      return undefined
    }
    const objectUrl = URL.createObjectURL(imageFile)
    setPreviewUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [imageFile, initial.imageUrl])

  const priceValue = useMemo(() => {
    const clean = String(form.price ?? '').trim().replace(',', '.')
    if (!/^\d+(?:\.\d{1,2})?$/.test(clean)) return null
    const value = Number(clean)
    return Number.isFinite(value) && value >= 0 ? value : null
  }, [form.price])

  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }))

  const handleImageChange = (event) => {
    const file = event.target.files?.[0] || null
    setImageError('')
    if (!file) {
      setImageFile(null)
      return
    }
    if (!IMAGE_TYPES.includes(file.type)) {
      setImageError('Elige una imagen JPG, PNG o WEBP.')
      event.target.value = ''
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setImageError('La imagen debe pesar 5 MB o menos.')
      event.target.value = ''
      return
    }
    setImageFile(file)
    // Allow choosing the same file again after cancelling/replacing it.
    event.target.value = ''
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit({ ...form, imageFile })
      }}
      className="space-y-4"
    >
      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Product Name *</label>
          <input required value={form.name || ''} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Remera Clásica" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Description</label>
          <textarea value={form.description || ''} onChange={(e) => set('description', e.target.value)} rows={3} placeholder="Describe the product..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white resize-none focus:outline-none focus:ring-2 focus:ring-purple-500" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Base Price *</label>
          <input
            required
            type="text"
            inputMode="decimal"
            pattern="[0-9]+([.,][0-9]{1,2})?"
            value={form.price ?? ''}
            onChange={(e) => set('price', e.target.value)}
            placeholder="29,90"
            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
          />
          <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">Acepta coma o punto decimal. El precio guardado no se modifica con la tasa.</p>
          {form.currency === 'USD' && priceValue !== null && Number(exchangeRateBs) > 0 && (
            <p className="text-xs text-blue-700 dark:text-blue-300 mt-1 font-medium">
              Equivale a Bs. {formatMoney(Math.round((priceValue * Number(exchangeRateBs) + Number.EPSILON) * 100) / 100, 'VES')} · tasa {formatMoney(Number(exchangeRateBs), 'VES')} Bs/USD
            </p>
          )}
          {form.currency === 'USD' && priceValue !== null && !(Number(exchangeRateBs) > 0) && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">Configura la tasa en Settings para calcular el equivalente en Bs.</p>
          )}
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Base Currency (USD default)</label>
          <select value={form.currency || 'USD'} onChange={(e) => set('currency', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500">
            <option>USD</option><option>ARS</option><option>EUR</option><option>MXN</option>
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Category</label>
          <input value={form.category || ''} onChange={(e) => set('category', e.target.value)} placeholder="e.g. Ropa" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Product Link</label>
          <input type="url" value={form.link || ''} onChange={(e) => set('link', e.target.value)} placeholder="https://..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Product Image</label>
          <label className="flex items-center justify-center gap-2 w-full min-h-12 px-3 py-3 rounded-xl border border-dashed border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-800 text-sm text-gray-600 dark:text-gray-300 cursor-pointer hover:border-purple-400 transition-colors">
            <ImagePlus size={17} className="text-purple-500" />
            <span>{imageFile ? imageFile.name : previewUrl ? 'Choose another image' : 'Choose an image to upload'}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleImageChange} className="sr-only" />
          </label>
          <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">JPG, PNG o WEBP · máximo 5 MB · se guarda en Cloudinary.</p>
          {imageError && <p className="text-xs text-red-600 mt-1">{imageError}</p>}
          {previewUrl && (
            <div className="mt-2 relative h-36 rounded-xl overflow-hidden border border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-900">
              <img src={previewUrl} alt="Vista previa del producto" className="w-full h-full object-contain" />
              {imageFile && (
                <button type="button" onClick={() => setImageFile(null)} title="Cancelar imagen nueva" className="absolute top-2 right-2 p-1.5 rounded-full bg-white/90 text-gray-700 shadow hover:text-red-600">
                  <X size={15} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="submit"
          disabled={loading || priceValue === null || Boolean(imageError)}
          className="flex items-center gap-2 px-5 py-2 rounded-xl bg-purple-500 text-white text-sm font-medium hover:bg-purple-600 transition-colors disabled:opacity-50"
        >
          {loading && <Loader2 size={14} className="animate-spin" />}
          Save Product
        </button>
      </div>
    </form>
  )
}

export default function Catalog() {
  const queryClient = useQueryClient()
  const [showAdd, setShowAdd] = useState(false)
  const [editProduct, setEditProduct] = useState(null)
  const [deleteId, setDeleteId] = useState(null)
  const [formError, setFormError] = useState('')

  const { data, isLoading, isError } = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.get('/catalog?all=true').then((r) => r.data?.data ?? []),
  })
  const { data: config } = useQuery({
    queryKey: ['config'],
    queryFn: () => api.get('/config').then((r) => r.data?.data ?? r.data),
  })

  const products = Array.isArray(data) ? data : []
  const exchangeRateBs = Number(config?.exchangeRateBs) || 0

  const addProduct = useMutation({
    mutationFn: (values) => api.post('/catalog', toFormData(values), {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['catalog'] })
      setFormError('')
      setShowAdd(false)
    },
    onError: (error) => {
      setFormError(error?.response?.data?.error || error?.response?.data?.errors?.[0]?.msg || 'No se pudo guardar el producto. Intenta de nuevo.')
    },
  })

  const updateProduct = useMutation({
    mutationFn: ({ id, ...values }) => api.put(`/catalog/${id}`, toFormData(values), {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['catalog'] })
      setFormError('')
      setEditProduct(null)
    },
    onError: (error) => {
      setFormError(error?.response?.data?.error || error?.response?.data?.errors?.[0]?.msg || 'No se pudo actualizar el producto. Intenta de nuevo.')
    },
  })

  const deleteProduct = useMutation({
    mutationFn: (id) => api.delete(`/catalog/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['catalog'] })
      setDeleteId(null)
    },
  })

  const toggleActive = async (product) => {
    const productId = product._id
    try {
      await api.put(`/catalog/${productId}`, { isActive: !product.isActive })
      queryClient.invalidateQueries({ queryKey: ['catalog'] })
    } catch (error) {
      console.error('[Catalog] Could not update product status:', error)
    }
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Product Catalog</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">{products.length} products</p>
        </div>
        <button
          onClick={() => { setFormError(''); setShowAdd(true) }}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-500 text-white text-sm font-semibold hover:bg-purple-600 transition-colors shadow-sm"
        >
          <Plus size={16} /> Add Product
        </button>
      </div>

      {isError && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          No se pudo cargar el catálogo. Recarga la página para volver a intentar.
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="animate-spin text-purple-500" /></div>
      ) : products.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 bg-white dark:bg-gray-900 rounded-2xl border border-dashed border-gray-300 dark:border-gray-700">
          <ShoppingBag size={48} className="text-gray-300 dark:text-gray-600 mb-4" />
          <p className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Agrega tu primer producto al catálogo</p>
          <p className="text-gray-500 dark:text-gray-400 text-sm mb-6">La IA usará estos productos y precios para responder consultas.</p>
          <button onClick={() => { setFormError(''); setShowAdd(true) }} className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-purple-500 text-white text-sm font-semibold hover:bg-purple-600 transition-colors">
            <Plus size={16} /> Add First Product
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {products.map((product) => {
            const isActive = product.isActive ?? true
            const currency = String(product.currency || 'USD').toUpperCase()
            const price = Number(product.price || 0)
            const priceBs = currency === 'USD' && exchangeRateBs > 0
              ? Math.round((price * exchangeRateBs + Number.EPSILON) * 100) / 100
              : null
            return (
              <div key={product._id} className={`bg-white dark:bg-gray-900 rounded-2xl border shadow-sm overflow-hidden transition-all hover:shadow-md ${isActive ? 'border-gray-100 dark:border-gray-800' : 'border-gray-200 dark:border-gray-700 opacity-60'}`}>
                <div className="relative h-44 bg-gray-100 dark:bg-gray-800">
                  {product.imageUrl ? (
                    <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center"><ShoppingBag size={36} className="text-gray-300 dark:text-gray-600" /></div>
                  )}
                  {!isActive && <div className="absolute inset-0 bg-gray-900/40 flex items-center justify-center"><span className="text-white text-xs font-semibold bg-gray-900/70 px-3 py-1 rounded-full">Inactive</span></div>}
                  {product.category && <span className="absolute top-2 left-2 text-xs font-medium bg-white/90 dark:bg-gray-900/90 text-gray-700 dark:text-gray-300 px-2 py-0.5 rounded-full">{product.category}</span>}
                </div>

                <div className="p-4">
                  <h3 className="font-semibold text-gray-900 dark:text-white text-sm truncate">{product.name}</h3>
                  {product.description && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">{product.description}</p>}
                  <div className="mt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-lg font-bold text-purple-600 dark:text-purple-400">
                        {currency === 'USD' ? '$' : ''}{formatMoney(price, currency)} <span className="text-xs font-normal text-gray-400">{currency}</span>
                      </span>
                      <ToggleSwitch checked={isActive} onChange={() => toggleActive(product)} />
                    </div>
                    {priceBs !== null && <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">≈ Bs. {formatMoney(priceBs, 'VES')} · tasa de Settings</p>}
                  </div>
                  <div className="flex items-center gap-2 mt-3 pt-3 border-t border-gray-100 dark:border-gray-800">
                    {product.link && <a href={product.link} target="_blank" rel="noopener noreferrer" className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"><ExternalLink size={14} /></a>}
                    <button onClick={() => { setFormError(''); setEditProduct(product) }} className="p-1.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/20 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"><Edit3 size={14} /></button>
                    <button onClick={() => setDeleteId(product._id)} className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors ml-auto"><Trash2 size={14} /></button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {showAdd && (
        <Modal title="Add New Product" onClose={() => { if (!addProduct.isPending) setShowAdd(false) }} maxWidth="max-w-2xl">
          <ProductForm onSubmit={(values) => addProduct.mutate(values)} loading={addProduct.isPending} error={formError} exchangeRateBs={exchangeRateBs} />
        </Modal>
      )}

      {editProduct && (
        <Modal title="Edit Product" onClose={() => { if (!updateProduct.isPending) setEditProduct(null) }} maxWidth="max-w-2xl">
          <ProductForm initial={editProduct} onSubmit={(values) => updateProduct.mutate({ id: editProduct._id, ...values })} loading={updateProduct.isPending} error={formError} exchangeRateBs={exchangeRateBs} />
        </Modal>
      )}

      {deleteId && (
        <Modal title="Delete Product" onClose={() => setDeleteId(null)} maxWidth="max-w-sm">
          <div className="text-center space-y-4 py-2">
            <div className="w-14 h-14 rounded-full bg-red-100 dark:bg-red-900/20 flex items-center justify-center mx-auto"><AlertTriangle size={24} className="text-red-500" /></div>
            <div>
              <p className="font-semibold text-gray-900 dark:text-white">Are you sure?</p>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">This action cannot be undone. The product will be permanently deleted.</p>
            </div>
            {deleteProduct.isError && <p className="text-sm text-red-600">{deleteProduct.error?.response?.data?.error || 'No se pudo eliminar el producto.'}</p>}
            <div className="flex gap-3">
              <button onClick={() => setDeleteId(null)} className="flex-1 px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">Cancel</button>
              <button onClick={() => deleteProduct.mutate(deleteId)} disabled={deleteProduct.isPending} className="flex-1 px-4 py-2 rounded-xl bg-red-500 text-white text-sm font-medium hover:bg-red-600 transition-colors disabled:opacity-50">
                {deleteProduct.isPending ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
