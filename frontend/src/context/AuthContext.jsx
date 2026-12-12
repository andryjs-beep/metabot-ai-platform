import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api, TOKEN_STORAGE_KEY } from '../api/client.js'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const queryClient = useQueryClient()
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_STORAGE_KEY)
    setUser(null)
    queryClient.clear()
  }, [queryClient])

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY)
    if (!token) {
      setLoading(false)
      return
    }

    api
      .get('/auth/me')
      .then((res) => {
        setUser(res.data?.data?.user || null)
      })
      .catch(() => {
        localStorage.removeItem(TOKEN_STORAGE_KEY)
        setUser(null)
      })
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    const onUnauthorized = () => logout()
    window.addEventListener('metabot:unauthorized', onUnauthorized)
    return () => window.removeEventListener('metabot:unauthorized', onUnauthorized)
  }, [logout])

  const login = async (email, password) => {
    const res = await api.post('/auth/login', { email, password })
    const { token, user: loggedUser } = res.data.data
    localStorage.setItem(TOKEN_STORAGE_KEY, token)
    queryClient.clear()
    setUser(loggedUser)
    return loggedUser
  }

  const register = async (name, email, password) => {
    const res = await api.post('/auth/register', { name, email, password })
    const { token, user: newUser } = res.data.data
    localStorage.setItem(TOKEN_STORAGE_KEY, token)
    queryClient.clear()
    setUser(newUser)
    return newUser
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
