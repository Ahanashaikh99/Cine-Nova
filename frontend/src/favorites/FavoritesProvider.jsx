import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api.js'
import { useAuth } from '../auth/authContext.js'
import { FavoritesContext } from './favoritesContext.js'

/**
 * Loads the signed-in user's favorites once, then keeps them in sync:
 * toggling updates the UI immediately and rolls back if the server call fails.
 */
export default function FavoritesProvider({ children }) {
  const { user, signIn, getAuthHeaders } = useAuth()
  // `uid` records whose favorites these are, so loading can be derived instead of stored.
  const [state, setState] = useState({ uid: null, items: [], error: null })
  const inFlight = useRef(new Set())

  useEffect(() => {
    if (!user) return undefined
    let cancelled = false
    getAuthHeaders()
      .then((headers) => api('/api/favorites', { headers }))
      .then((data) => {
        if (!cancelled) setState({ uid: user.uid, items: data.favorites, error: null })
      })
      .catch((err) => {
        if (!cancelled) setState({ uid: user.uid, items: [], error: err.message })
      })
    return () => {
      cancelled = true
    }
  }, [user, getAuthHeaders])

  const ready = Boolean(user) && state.uid === user.uid
  const items = useMemo(() => (ready ? state.items : []), [ready, state.items])
  const loading = Boolean(user) && !ready

  const isFavorite = useCallback((id) => items.some((f) => f.tmdbId === id), [items])

  const toggle = useCallback(
    async (movie) => {
      if (!user) {
        await signIn()
        return
      }
      const id = movie.id
      if (inFlight.current.has(id)) return
      inFlight.current.add(id)

      const existing = items.find((f) => f.tmdbId === id)
      const entry = existing ?? {
        tmdbId: id,
        mediaType: 'movie',
        title: movie.title || 'Untitled',
        posterPath: movie.poster_path ?? null,
        addedAt: new Date().toISOString(),
      }
      const without = (list) => list.filter((f) => f.tmdbId !== id)
      const apply = (fn, error = null) => setState((s) => ({ ...s, items: fn(s.items), error }))

      apply(existing ? without : (list) => [entry, ...without(list)])
      try {
        const headers = await getAuthHeaders()
        if (existing) {
          await api(`/api/favorites/${id}`, { method: 'DELETE', headers })
        } else {
          await api('/api/favorites', {
            method: 'POST',
            headers,
            body: { tmdbId: id, title: entry.title, posterPath: entry.posterPath },
          })
        }
      } catch (err) {
        apply(existing ? (list) => [entry, ...without(list)] : without, err.message)
      } finally {
        inFlight.current.delete(id)
      }
    },
    [user, items, signIn, getAuthHeaders],
  )

  const value = useMemo(
    () => ({ items, loading, error: state.error, isFavorite, toggle }),
    [items, loading, state.error, isFavorite, toggle],
  )
  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>
}
