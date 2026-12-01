import { createContext, useContext } from 'react'

export const AuthContext = createContext(null)

/** { user, loading, devMode, signIn, signOut, getAuthHeaders } - shared by favorites, reviews, etc. */
export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>')
  return value
}
