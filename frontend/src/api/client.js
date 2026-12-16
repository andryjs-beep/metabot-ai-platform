import axios from 'axios'

const baseURL = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL.replace(/\/$/, '')}/api`
  : '/api'

export const TOKEN_STORAGE_KEY = 'metabot_token'

// Session token is stored per browser tab (sessionStorage). This lets you open
// two different platform accounts in two tabs without one overwriting the other.
// The old shared localStorage token is migrated once and then removed.
export const authStorage = {
  get: () => {
    try {
      const sessionToken = sessionStorage.getItem(TOKEN_STORAGE_KEY)
      if (sessionToken) return sessionToken
      const legacyToken = localStorage.getItem(TOKEN_STORAGE_KEY)
      if (legacyToken) {
        sessionStorage.setItem(TOKEN_STORAGE_KEY, legacyToken)
        localStorage.removeItem(TOKEN_STORAGE_KEY)
        return legacyToken
      }
      return null
    } catch {
      return null
    }
  },
  set: (token) => {
    try {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, token)
      localStorage.removeItem(TOKEN_STORAGE_KEY)
    } catch {
      // ignore storage errors (private mode / disabled storage)
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(TOKEN_STORAGE_KEY)
      localStorage.removeItem(TOKEN_STORAGE_KEY)
    } catch {
      // ignore storage errors
    }
  },
}

export const api = axios.create({
  baseURL,
  headers: {
    'Content-Type': 'application/json',
  },
})

// Attach JWT Bearer token to every request
api.interceptors.request.use(
  (config) => {
    const token = authStorage.get()
    if (token) {
      config.headers.Authorization = `Bearer ${token}`
    }
    return config
  },
  (error) => Promise.reject(error)
)

// Handle 401 unauthorized globally (except login/register attempts)
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const url = error.config?.url || ''
    if (
      error.response?.status === 401 &&
      !url.includes('/auth/login') &&
      !url.includes('/auth/register')
    ) {
      authStorage.clear()
      window.dispatchEvent(new Event('metabot:unauthorized'))
    }
    const message =
      error.response?.data?.error ||
      error.response?.data?.message ||
      error.message ||
      'An error occurred'
    console.error('[API Error]', message)
    return Promise.reject(error)
  }
)
