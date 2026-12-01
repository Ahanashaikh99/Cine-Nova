// TMDb only serves the first 500 pages.
const MAX_PAGE = 500

export default function Pagination({ page, totalPages, onChange }) {
  const last = Math.min(totalPages || 1, MAX_PAGE)
  if (last <= 1) return null
  return (
    <nav className="pagination" aria-label="Pagination">
      <button type="button" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        ← Previous
      </button>
      <span>
        Page {page} of {last}
      </span>
      <button type="button" disabled={page >= last} onClick={() => onChange(page + 1)}>
        Next →
      </button>
    </nav>
  )
}
