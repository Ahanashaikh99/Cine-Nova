import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../api.js'
import MovieGrid from '../components/MovieGrid.jsx'
import Pagination from '../components/Pagination.jsx'
import SearchFilters from '../components/SearchFilters.jsx'
import TrendingSection from '../components/TrendingSection.jsx'

const FIELDS = ['query', 'genre', 'year', 'minRating', 'sort', 'order']

/** Turns the URL's search params into the backend request (or null when nothing is selected). */
function buildRequest(params) {
  const v = Object.fromEntries(FIELDS.map((f) => [f, params.get(f) ?? '']))
  const page = Math.max(1, Number(params.get('page')) || 1)
  const out = new URLSearchParams()
  out.set('page', String(page))

  if (v.query.trim()) {
    out.set('query', v.query.trim())
    if (v.year) out.set('year', v.year)
    return { url: `/api/search?${out}`, titleSearch: true, otherFilters: Boolean(v.genre || v.minRating || v.sort || v.order), page }
  }
  if (v.genre || v.year || v.minRating || v.sort || v.order) {
    if (v.genre) out.set('genre', v.genre)
    if (v.year) out.set('year', v.year)
    if (v.minRating) out.set('min_rating', v.minRating)
    if (v.sort) out.set('sort', v.sort)
    if (v.order) out.set('order', v.order)
    return { url: `/api/discover?${out}`, titleSearch: false, otherFilters: false, page }
  }
  return null
}

export default function TopPage() {
  const [params, setParams] = useSearchParams()
  const [genres, setGenres] = useState([])
  const [result, setResult] = useState({ url: null, data: null, error: null })

  const request = useMemo(() => buildRequest(params), [params])
  const url = request?.url ?? null
  const initial = useMemo(() => Object.fromEntries(FIELDS.map((f) => [f, params.get(f) ?? ''])), [params])

  useEffect(() => {
    let cancelled = false
    api('/api/genres')
      .then((data) => {
        if (!cancelled) setGenres(data.genres)
      })
      .catch(() => {
        // The genre dropdown just stays empty if the list can't be loaded.
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!url) return undefined
    let cancelled = false
    api(url)
      .then((data) => {
        if (!cancelled) setResult({ url, data, error: null })
      })
      .catch((err) => {
        if (!cancelled) setResult({ url, data: null, error: err.message })
      })
    return () => {
      cancelled = true
    }
  }, [url])

  const loading = Boolean(url) && result.url !== url
  const apply = (values) => {
    const next = new URLSearchParams()
    for (const f of FIELDS) if (values[f] !== '') next.set(f, values[f])
    setParams(next)
  }
  const goToPage = (page) => {
    const next = new URLSearchParams(params)
    next.set('page', String(page))
    setParams(next)
    window.scrollTo({ top: 0 })
  }

  const data = result.url === url ? result.data : null
  const error = result.url === url ? result.error : null

  return (
    <div className="page">
      <section className="hero">
        <h1>Find your next movie</h1>
        <p>Search by title, or filter by genre, year and rating. Tap the heart to save a movie.</p>
      </section>

      <SearchFilters
        key={params.toString()}
        initial={initial}
        genres={genres}
        onApply={apply}
        onReset={() => setParams(new URLSearchParams())}
      />

      {request?.titleSearch && request.otherFilters && (
        <p className="notice">Title search only uses the year filter. Clear the search box to filter by genre, rating or sort.</p>
      )}

      {!request && <TrendingSection />}

      {request && (
        <section className="section" aria-live="polite">
          {loading && <p className="status">Loading…</p>}
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          {data && data.results.length === 0 && <p className="status">No movies found. Try different filters.</p>}
          {data && data.results.length > 0 && (
            <>
              <p className="status">{data.total_results.toLocaleString()} results</p>
              <MovieGrid movies={data.results} />
              <Pagination page={request.page} totalPages={data.total_pages} onChange={goToPage} />
            </>
          )}
        </section>
      )}
    </div>
  )
}
