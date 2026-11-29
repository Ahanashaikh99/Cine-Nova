import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { firebaseEnabled } from '../config.js'
import { AuthContext } from './authContext.js'

const DEV_USER = { uid: 'demo', displayName: 'Demo user' }

/**
 * Provides the signed-in user.
 * - Firebase configured: Google sign-in; API calls carry the user's ID token.
 * - Not configured (dev mode): a fixed demo user; API calls send X-Dev-User, which the
 *   backend only accepts while it runs on its in-memory database outside production.
 */
export default function AuthProvider({ children }) {
  const devMode = !firebaseEnabled
  const [fbUser, setFbUser] = useState(null)
  const [loading, setLoading] = useState(firebaseEnabled)
  const firebaseRef = useRef(null)

  useEffect(() => {
    if (!firebaseEnabled) return undefined
    let cancelled = false
    let unsubscribe = () => {}
    import('../firebase.js').then((fb) => {
      if (cancelled) return
      firebaseRef.current = fb
      unsubscribe = fb.onAuthStateChanged(fb.auth, (next) => {
        setFbUser(next)
        setLoading(false)
      })
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  const user = devMode ? DEV_USER : fbUser

  const getAuthHeaders = useCallback(async () => {
    if (devMode) return { 'X-Dev-User': DEV_USER.uid }
    if (!fbUser) return {}
    return { Authorization: `Bearer ${await fbUser.getIdToken()}` }
  }, [devMode, fbUser])

  const signIn = useCallback(async () => {
    if (devMode) return
    const fb = firebaseRef.current ?? (await import('../firebase.js'))
    try {
      await fb.signInWithPopup(fb.auth, fb.provider)
    } catch (err) {
      // Closing the popup is not an error worth showing.
      if (err?.code !== 'auth/popup-closed-by-user' && err?.code !== 'auth/cancelled-popup-request') throw err
    }
  }, [devMode])

  const signOut = useCallback(async () => {
    if (devMode) return
    const fb = firebaseRef.current ?? (await import('../firebase.js'))
    await fb.signOut(fb.auth)
  }, [devMode])

  const value = useMemo(
    () => ({ user, loading, devMode, signIn, signOut, getAuthHeaders }),
    [user, loading, devMode, signIn, signOut, getAuthHeaders],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
