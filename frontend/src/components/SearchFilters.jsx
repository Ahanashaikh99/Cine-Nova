import { useState } from 'react'

const SORTS = [
  ['popularity', 'Popularity'],
  ['vote_average', 'Rating'],
  ['release_date', 'Release date'],
]

/**
 * Search box + filters. Calls onApply(values) on submit; the parent puts them in the URL.
 * Title search uses `query` and `year`; the other filters use /api/discover.
 */
export default function SearchFilters({ initial, genres, onApply, onReset }) {
  const [values, setValues] = useState(initial)
  const set = (name) => (e) => setValues((v) => ({ ...v, [name]: e.target.value }))

  return (
    <form
      className="filters"
      onSubmit={(e) => {
        e.preventDefault()
        onApply(values)
      }}
    >
      <label className="field grow">
        <span>Search by title</span>
        <input type="search" value={values.query} onChange={set('query')} placeholder="e.g. Inception" maxLength={500} />
      </label>
      <label className="field">
        <span>Genre</span>
        <select value={values.genre} onChange={set('genre')}>
          <option value="">Any</option>
          {genres.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Year</span>
        <input type="number" value={values.year} onChange={set('year')} min="1874" max="2100" placeholder="Any" />
      </label>
      <label className="field">
        <span>Min rating</span>
        <select value={values.minRating} onChange={set('minRating')}>
          <option value="">Any</option>
          {[5, 6, 7, 8, 9].map((n) => (
            <option key={n} value={n}>
              {n}+
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Sort by</span>
        <select value={values.sort} onChange={set('sort')}>
          <option value="">Default</option>
          {SORTS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Order</span>
        <select value={values.order} onChange={set('order')}>
          <option value="">Default</option>
          <option value="desc">High to low</option>
          <option value="asc">Low to high</option>
        </select>
      </label>
      <div className="actions">
        <button type="submit" className="primary">
          Apply
        </button>
        <button type="button" onClick={onReset}>
          Reset
        </button>
      </div>
    </form>
  )
}
