import { useAuth } from '../auth/authContext.js'
import { useFavorites } from '../favorites/favoritesContext.js'
import { posterUrl, releaseYear } from '../utils.js'

/**
 * One movie tile with a favorite (heart) button.
 * Accepts the movie shape returned by /api/search and /api/discover.
 * Details-page link: wrap or extend this card once the details route exists.
 */
export default function MovieCard({ movie }) {
  const { user } = useAuth()
  const { isFavorite, toggle, loading } = useFavorites()
  const saved = isFavorite(movie.id)
  const poster = posterUrl(movie)
  const year = releaseYear(movie)
  const rating = typeof movie.vote_average === 'number' && movie.vote_average > 0 ? movie.vote_average.toFixed(1) : null

  return (
    <article className="card">
      <div className="card-poster">
        {poster ? (
          <img src={poster} alt={`${movie.title} poster`} loading="lazy" />
        ) : (
          <div className="no-poster">No poster</div>
        )}
        <button
          type="button"
          className={`heart${saved ? ' on' : ''}`}
          aria-pressed={saved}
          aria-label={saved ? `Remove ${movie.title} from favorites` : `Add ${movie.title} to favorites`}
          title={user ? undefined : 'Sign in to save favorites'}
          disabled={loading}
          onClick={() => toggle(movie)}
        >
          {saved ? '♥' : '♡'}
        </button>
      </div>
      <div className="card-body">
        <h3>{movie.title}</h3>
        {(year || rating) && (
          <p className="meta">
            {year}
            {year && rating ? ' · ' : ''}
            {rating && `★ ${rating}`}
          </p>
        )}
      </div>
    </article>
  )
}
