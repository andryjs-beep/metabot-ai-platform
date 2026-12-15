import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Shield, Users, CheckCircle, XCircle, Loader2, KeyRound } from 'lucide-react'
import { api } from '../api/client.js'

export default function Admin() {
  const queryClient = useQueryClient()
  const [resetUser, setResetUser] = useState(null)
  const [newPassword, setNewPassword] = useState('')
  const [resetFeedback, setResetFeedback] = useState('')

  const { data: users, isLoading, error } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => api.get('/admin/users').then((r) => r.data?.data ?? []),
  })

  const toggleMutation = useMutation({
    mutationFn: (id) => api.put(`/admin/users/${id}/toggle`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-users'] })
    },
  })

  const planMutation = useMutation({
    mutationFn: ({ id, plan }) => api.put(`/admin/users/${id}/plan`, { plan }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-users'] })
    },
  })

  const resetPasswordMutation = useMutation({
    mutationFn: ({ id, password }) => api.patch(`/admin/users/${id}/password`, { password }),
    onSuccess: () => {
      setResetUser(null)
      setNewPassword('')
      setResetFeedback('Contraseña actualizada correctamente.')
      setTimeout(() => setResetFeedback(''), 4000)
    },
  })

  if (isLoading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-64">
        <Loader2 className="animate-spin text-purple-500" size={32} />
      </div>
    )
  }

  if (error) {
    return (
      <div className="p-8 max-w-4xl">
        <div className="p-5 rounded-2xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-sm text-red-700 dark:text-red-300">
          No tienes permisos de administrador para ver esta sección.
        </div>
      </div>
    )
  }

  const list = Array.isArray(users) ? users : []

  return (
    <div className="p-4 sm:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Shield size={24} className="text-purple-500" />
            <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white">
              Super Admin
            </h1>
          </div>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            Gestiona las cuentas registradas en tu plataforma SaaS
          </p>
        </div>
        <div className="flex items-center gap-2 px-4 py-2 rounded-xl bg-purple-50 dark:bg-purple-900/20 text-purple-700 dark:text-purple-300 text-sm font-semibold">
          <Users size={16} />
          <span>{list.length} cuentas</span>
        </div>
      </div>

      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[640px]">
          <thead>
            <tr className="border-b border-gray-100 dark:border-gray-800 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase">
              <th className="px-5 py-3.5">Cliente</th>
              <th className="px-5 py-3.5">Rol</th>
              <th className="px-5 py-3.5">Plan / Uso</th>
              <th className="px-5 py-3.5">Redes conectadas</th>
              <th className="px-5 py-3.5">Registro</th>
              <th className="px-5 py-3.5">Estado</th>
              <th className="px-5 py-3.5 text-right">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800 text-sm">
            {list.map((u) => (
              <tr key={u.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                <td className="px-5 py-4">
                  <p className="font-semibold text-gray-900 dark:text-white">{u.name}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{u.email}</p>
                </td>
                <td className="px-5 py-4">
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                      u.role === 'admin'
                        ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300'
                        : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
                    }`}
                  >
                    {u.role}
                  </span>
                </td>
                <td className="px-5 py-4">
                  <div className="space-y-1">
                    <select
                      value={u.plan || 'free'}
                      onChange={(e) => planMutation.mutate({ id: u.id, plan: e.target.value })}
                      disabled={planMutation.isPending}
                      className="px-2.5 py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs font-semibold text-gray-800 dark:text-gray-200"
                    >
                      <option value="free">Gratis (máx 2 flujos)</option>
                      <option value="pro">Pro (máx 15 flujos)</option>
                      <option value="agency">Agencia (Ilimitado)</option>
                    </select>
                    <p className="text-[11px] text-gray-400">
                      Uso: {u.automationsUsed ?? 0} / {u.maxAutomations === null || u.maxAutomations > 9999 ? '∞' : u.maxAutomations} flujos
                    </p>
                  </div>
                </td>
                <td className="px-5 py-4 text-xs text-gray-600 dark:text-gray-300">
                  {u.pageName ? (
                    <div>
                      <p className="font-medium">{u.pageName}</p>
                      {u.instagramUsername && (
                        <p className="text-pink-600 dark:text-pink-400">@{u.instagramUsername}</p>
                      )}
                    </div>
                  ) : (
                    <span className="text-gray-400">Sin conectar</span>
                  )}
                </td>
                <td className="px-5 py-4 text-xs text-gray-500 dark:text-gray-400">
                  {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '-'}
                </td>
                <td className="px-5 py-4">
                  {u.isActive ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-green-600 dark:text-green-400">
                      <CheckCircle size={14} /> Activa
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400">
                      <XCircle size={14} /> Pausada
                    </span>
                  )}
                </td>
                <td className="px-5 py-4 text-right">
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setResetUser(u)
                        setNewPassword('')
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-50 text-amber-700 hover:bg-amber-100 dark:bg-amber-900/20 dark:text-amber-300 transition-colors"
                    >
                      <KeyRound size={13} />
                      Cambiar clave
                    </button>
                    {u.role !== 'admin' && (
                      <button
                        type="button"
                        onClick={() => toggleMutation.mutate(u.id)}
                        disabled={toggleMutation.isPending}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                          u.isActive
                            ? 'bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-900/20 dark:text-red-400'
                            : 'bg-green-50 text-green-600 hover:bg-green-100 dark:bg-green-900/20 dark:text-green-400'
                        }`}
                      >
                        {u.isActive ? 'Desactivar' : 'Activar'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {resetFeedback && (
        <div className="p-3 rounded-xl bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800 text-xs font-semibold text-green-700 dark:text-green-300">
          {resetFeedback}
        </div>
      )}

      {resetUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 w-full max-w-md p-6 space-y-4 shadow-xl">
            <div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white">
                Restablecer contraseña
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                Usuario: <strong>{resetUser.name || resetUser.email}</strong> ({resetUser.email})
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                Nueva contraseña (mín. 6 caracteres)
              </label>
              <input
                type="text"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Ej: NuevaClave2026"
                className="w-full px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResetUser(null)}
                className="px-4 py-2 text-xs font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={newPassword.trim().length < 6 || resetPasswordMutation.isPending}
                onClick={() =>
                  resetPasswordMutation.mutate({ id: resetUser.id, password: newPassword.trim() })
                }
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50"
              >
                {resetPasswordMutation.isPending ? 'Guardando...' : 'Guardar clave'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
