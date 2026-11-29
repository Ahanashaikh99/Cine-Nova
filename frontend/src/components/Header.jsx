import { NavLink } from 'react-router-dom'
import { useAuth } from '../auth/authContext.js'
import { useFavorites } from '../favorites/favoritesContext.js'

export default function Header() {
  const { user, devMode, loading, signIn, signOut } = useAuth()
  const { items } = useFavorites()

  return (
    <header className="header">
      <NavLink to="/" className="brand">
        Cine-Nova
      </NavLink>
      <nav className="nav" aria-label="Main">
        <NavLink to="/" end>
          Top
        </NavLink>
        <NavLink to="/favorites">Favorites{user && items.length > 0 ? ` (${items.length})` : ''}</NavLink>
      </nav>
      <div className="account">
        {devMode ? (
          <span className="badge" title="Firebase is not configured: using a demo user">
            Dev mode
          </span>
        ) : loading ? null : user ? (
          <>
            <span className="user-name">{user.displayName || user.email}</span>
            <button type="button" onClick={signOut}>
              Sign out
            </button>
          </>
        ) : (
          <button type="button" onClick={signIn}>
            Sign in with Google
          </button>
        )}
      </div>
    </header>
  )
}
