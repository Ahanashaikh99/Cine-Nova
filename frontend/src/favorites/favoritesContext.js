import { createContext, useContext } from 'react'

export const FavoritesContext = createContext(null)

/** { items, loading, error, isFavorite(id), toggle(movie) } */
export function useFavorites() {
  const value = useContext(FavoritesContext)
  if (!value) throw new Error('useFavorites must be used inside <FavoritesProvider>')
  return value
}
