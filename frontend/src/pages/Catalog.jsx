import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Plus,
  Edit3,
  Trash2,
  ExternalLink,
  ShoppingBag,
  Loader2,
  AlertTriangle,
} from 'lucide-react'
import { api } from '../api/client.js'
import Modal from '../components/Modal.jsx'
import ToggleSwitch from '../components/ToggleSwitch.jsx'

const DEMO_PRODUCTS = [
  { id: 'p1', name: 'Remera Clásica', description: 'Remera de algodón 100% con diseño minimalista.', price: 2500, currency: 'ARS', category: 'Ropa', link: 'https://tienda.com/remera', imageUrl: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=400&q=80', active: true },
  { id: 'p2', name: 'Jean Slim', description: 'Jean ajustado de alta calidad, disponible en varios talles.', price: 5500, currency: 'ARS', category: 'Ropa', link: 'https://tienda.com/jean', imageUrl: 'https://images.unsplash.com/photo-1542272604-787c3835535d?w=400&q=80', active: true },
  { id: 'p3', name: 'Zapatillas Urbanas', description: 'Zapatillas cómodas para uso diario con suela ergonómica.', price: 12000, currency: 'ARS', category: 'Calzado', link: 'https://tienda.com/zapatillas', imageUrl: 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=400&q=80', active: false },
  { id: 'p4', name: 'Campera Rompeviento', description: 'Campera ligera ideal para entretiempo.', price: 8900, currency: 'ARS', category: 'Ropa', link: 'https://tienda.com/campera', imageUrl: 'https://images.unsplash.com/photo-1591047139829-d91aecb6caea?w=400&q=80', active: true },
]

const EMPTY_FORM = { name: '', description: '', price: '', currency: 'ARS', category: '', link: '', imageUrl: '' }

function ProductForm({ initial = EMPTY_FORM, onSubmit, loading }) {
  const [form, setForm] = useState(initial)
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); onSubmit(form) }}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Product Name *</label>
          <input required value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Remera Clásica" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Description</label>
          <textarea value={form.description} onChange={(e) => set('description', e.target.value)} rows={3} placeholder="Describe the product..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white resize-none focus:outline-none focus:ring-2 focus:ring-purple-500" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Price *</label>
          <input required type="number" min="0" value={form.price} onChange={(e) => set('price', e.target.value)} placeholder="2500" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Currency</label>
          <select value={form.currency} onChange={(e) => set('currency', e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500">
            <option>ARS</option><option>USD</option><option>EUR</option><option>MXN</option>
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Category</label>
          <input value={form.category} onChange={(e) => set('category', e.target.value)} placeholder="e.g. Ropa" className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Product Link</label>
          <input type="url" value={form.link} onChange={(e) => set('link', e.target.value)} placeholder="https://..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Image URL</label>
          <input type="url" value={form.imageUrl} onChange={(e) => set('imageUrl', e.target.value)} placeholder="https://..." className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500" />
          {form.imageUrl && (
            <div className="mt-2 relative h-32 rounded-xl overflow-hidden border border-gray-100 dark:border-gray-800">
              <img src={form.imageUrl} alt="Preview" className="w-full h-full object-cover" onError={(e) => { e.target.style.display = 'none' }} />
            </div>
          )}
        </div>
      </div>

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="submit"
          disabled={loading}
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
  const [localProducts, setLocalProducts] = useState(null)

  const { data, isLoading } = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.get('/catalog?all=true').then((r) => r.data?.data ?? r.data),
    placeholderData: DEMO_PRODUCTS,
  })

  const products = localProducts || (Array.isArray(data) ? data : DEMO_PRODUCTS)

  const addProduct = useMutation({
    mutationFn: (p) => api.post('/catalog', { ...p, price: p.price ? Number(p.price) : undefined }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['catalog'] }); setShowAdd(false) },
    onError: (_, vars) => {
      setLocalProducts((prev) => [...(prev || products), { ...vars, id: `local_${Date.now()}`, isActive: true }])
      setShowAdd(false)
    },
  })

  const updateProduct = useMutation({
    mutationFn: ({ id, ...data }) => api.put(`/catalog/${id}`, { ...data, price: data.price ? Number(data.price) : undefined }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['catalog'] }); setEditProduct(null) },
    onError: (_, vars) => {
      setLocalProducts((prev) => (prev || products).map((p) => (p._id || p.id) === vars.id ? { ...p, ...vars } : p))
      setEditProduct(null)
    },
  })

  const deleteProduct = useMutation({
    mutationFn: (id) => api.delete(`/catalog/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['catalog'] }); setDeleteId(null) },
    onError: (_, id) => {
      setLocalProducts((prev) => (prev || products).filter((p) => (p._id || p.id) !== id))
      setDeleteId(null)
    },
  })

  const toggleActive = async (product) => {
    const prodId = product._id || product.id
    const currentActive = product.isActive ?? product.active ?? true
    try {
      await api.put(`/catalog/${prodId}`, { isActive: !currentActive })
      queryClient.invalidateQueries({ queryKey: ['catalog'] })
    } catch {
      setLocalProducts((prev) => (prev || products).map((p) => (p._id || p.id) === prodId ? { ...p, isActive: !currentActive, active: !currentActive } : p))
    }
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Product Catalog</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">{products.length} products</p>
        </div>
        <button
          onClick={() => setShowAdd(true)}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-500 text-white text-sm font-semibold hover:bg-purple-600 transition-colors shadow-sm"
        >
          <Plus size={16} />
          Add Product
        </button>
      </div>

      {/* Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {[1,2,3,4].map((i) => (
            <div key={i} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 overflow-hidden animate-pulse">
              <div className="h-44 bg-gray-200 dark:bg-gray-700" />
              <div className="p-4 space-y-2">
                <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-3/4" />
                <div className="h-3 bg-gray-100 dark:bg-gray-800 rounded w-1/2" />
              </div>
            </div>
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 bg-white dark:bg-gray-900 rounded-2xl border border-dashed border-gray-300 dark:border-gray-700">
          <ShoppingBag size={48} className="text-gray-300 dark:text-gray-600 mb-4" />
          <p className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Agrega tu primer producto al catálogo</p>
          <p className="text-gray-500 dark:text-gray-400 text-sm mb-6">Start by adding products so the AI can share them with customers.</p>
          <button onClick={() => setShowAdd(true)} className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-purple-500 text-white text-sm font-semibold hover:bg-purple-600 transition-colors">
            <Plus size={16} /> Add First Product
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {products.map((product) => {
            const prodId = product._id || product.id
            const isActive = product.isActive ?? product.active ?? true
            return (
              <div key={prodId} className={`bg-white dark:bg-gray-900 rounded-2xl border shadow-sm overflow-hidden transition-all hover:shadow-md ${isActive ? 'border-gray-100 dark:border-gray-800' : 'border-gray-200 dark:border-gray-700 opacity-60'}`}>
                {/* Image */}
                <div className="relative h-44 bg-gray-100 dark:bg-gray-800">
                  {product.imageUrl ? (
                    <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <ShoppingBag size={36} className="text-gray-300 dark:text-gray-600" />
                    </div>
                  )}
                  {!isActive && (
                    <div className="absolute inset-0 bg-gray-900/40 flex items-center justify-center">
                      <span className="text-white text-xs font-semibold bg-gray-900/70 px-3 py-1 rounded-full">Inactive</span>
                    </div>
                  )}
                  {product.category && (
                    <span className="absolute top-2 left-2 text-xs font-medium bg-white/90 dark:bg-gray-900/90 text-gray-700 dark:text-gray-300 px-2 py-0.5 rounded-full">
                      {product.category}
                    </span>
                  )}
                </div>

                {/* Info */}
                <div className="p-4">
                  <h3 className="font-semibold text-gray-900 dark:text-white text-sm truncate">{product.name}</h3>
                  {product.description && (
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">{product.description}</p>
                  )}
                  <div className="flex items-center justify-between mt-3">
                    <span className="text-lg font-bold text-purple-600 dark:text-purple-400">
                      ${Number(product.price || 0).toLocaleString()}
                      <span className="text-xs font-normal text-gray-400 ml-1">{product.currency}</span>
                    </span>
                    <ToggleSwitch checked={isActive} onChange={() => toggleActive(product)} />
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 mt-3 pt-3 border-t border-gray-100 dark:border-gray-800">
                    {product.link && (
                      <a href={product.link} target="_blank" rel="noopener noreferrer" className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors">
                        <ExternalLink size={14} />
                      </a>
                    )}
                    <button onClick={() => setEditProduct(product)} className="p-1.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/20 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors">
                      <Edit3 size={14} />
                    </button>
                    <button onClick={() => setDeleteId(prodId)} className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors ml-auto">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Add Modal */}
      {showAdd && (
        <Modal title="Add New Product" onClose={() => setShowAdd(false)} maxWidth="max-w-2xl">
          <ProductForm onSubmit={(form) => addProduct.mutate(form)} loading={addProduct.isPending} />
        </Modal>
      )}

      {/* Edit Modal */}
      {editProduct && (
        <Modal title="Edit Product" onClose={() => setEditProduct(null)} maxWidth="max-w-2xl">
          <ProductForm
            initial={editProduct}
            onSubmit={(form) => updateProduct.mutate({ id: editProduct._id || editProduct.id, ...form })}
            loading={updateProduct.isPending}
          />
        </Modal>
      )}

      {/* Delete Confirm */}
      {deleteId && (
        <Modal title="Delete Product" onClose={() => setDeleteId(null)} maxWidth="max-w-sm">
          <div className="text-center space-y-4 py-2">
            <div className="w-14 h-14 rounded-full bg-red-100 dark:bg-red-900/20 flex items-center justify-center mx-auto">
              <AlertTriangle size={24} className="text-red-500" />
            </div>
            <div>
              <p className="font-semibold text-gray-900 dark:text-white">Are you sure?</p>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">This action cannot be undone. The product will be permanently deleted.</p>
            </div>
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
