import { Link } from 'react-router-dom'
import { useAuth } from '../auth/authContext.js'
import MovieGrid from '../components/MovieGrid.jsx'
import { useFavorites } from '../favorites/favoritesContext.js'

export default function FavoritesPage() {
  const { user, loading: authLoading, signIn } = useAuth()
  const { items, loading, error } = useFavorites()

  // Favorites are stored in the shape of docs/schema.md; cards expect movie-like objects.
  const movies = items.map((f) => ({ id: f.tmdbId, title: f.title, poster_path: f.posterPath }))

  return (
    <div className="page">
      <section className="hero">
        <h1>My favorites</h1>
      </section>

      {authLoading && <p className="status">Loading…</p>}

      {!authLoading && !user && (
        <div className="empty">
          <p>Sign in to see the movies you saved.</p>
          <button type="button" className="primary" onClick={signIn}>
            Sign in with Google
          </button>
        </div>
      )}

      {user && loading && <p className="status">Loading your favorites…</p>}
      {user && error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}

      {user && !loading && !error && movies.length === 0 && (
        <div className="empty">
          <p>You haven't saved any movies yet.</p>
          <Link to="/" className="button primary">
            Find movies
          </Link>
        </div>
      )}

      {user && movies.length > 0 && (
        <>
          <p className="status">{movies.length} saved</p>
          <MovieGrid movies={movies} />
        </>
      )}
    </div>
  )
}
