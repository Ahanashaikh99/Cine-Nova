const IMAGE_BASE = 'https://image.tmdb.org/t/p/w342'

/** /api/search returns poster_url; /api/discover returns only poster_path. */
export function posterUrl(movie) {
  if (movie.poster_url) return movie.poster_url
  return movie.poster_path ? `${IMAGE_BASE}${movie.poster_path}` : null
}

export function releaseYear(movie) {
  return movie.release_date ? movie.release_date.slice(0, 4) : null
}
