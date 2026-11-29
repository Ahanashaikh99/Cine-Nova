import { useEffect, useState } from 'react'

// Backend address. Defaults to the team port (5001).
// To use a different port on your own computer, set VITE_API_URL in frontend/.env.local
const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:5001'
const POSTER_URL = 'https://image.tmdb.org/t/p/w342'

function Trending() {
  const [timeWindow, setTimeWindow] = useState('week')
  const [result, setResult] = useState({ timeWindow: null, movies: [], error: null })

  useEffect(() => {
    let cancelled = false

    fetch(`${API_URL}/api/trending?window=${timeWindow}`)
      .then((response) => {
        if (!response.ok) throw new Error(`the server returned an error (${response.status})`)
        return response.json()
      })
      .then((data) => {
        if (!cancelled) setResult({ timeWindow, movies: data.results, error: null })
      })
      .catch((error) => {
        if (!cancelled) setResult({ timeWindow, movies: [], error: error.message })
      })

    return () => {
      cancelled = true
    }
  }, [timeWindow])

  const loading = result.timeWindow !== timeWindow

  return (
    <section className="section">
      <div className="section-header">
        <h2>Trending</h2>
        <div className="toggle">
          <button
            className={timeWindow === 'day' ? 'active' : ''}
            onClick={() => setTimeWindow('day')}
          >
            Today
          </button>
          <button
            className={timeWindow === 'week' ? 'active' : ''}
            onClick={() => setTimeWindow('week')}
          >
            This week
          </button>
        </div>
      </div>

      {loading && <p className="placeholder">Loading trending movies...</p>}

      {!loading && result.error && (
        <p className="placeholder">Could not load trending movies: {result.error}</p>
      )}

      {!loading && !result.error && (
        <div className="movie-grid">
          {result.movies.map((movie) => (
            <article className="movie-card" key={movie.id}>
              {movie.poster_path ? (
                <img src={POSTER_URL + movie.poster_path} alt={movie.title} loading="lazy" />
              ) : (
                <div className="no-poster">No poster</div>
              )}
              <h3>{movie.title}</h3>
              <p>
                {movie.release_date ? movie.release_date.slice(0, 4) : 'TBA'}
                {' · '}
                {movie.vote_count > 0 && movie.vote_average != null ? movie.vote_average.toFixed(1) + ' / 10' : 'Not rated'}
              </p>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

export default Trending
