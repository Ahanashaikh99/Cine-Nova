export const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const imageUrl = (path, size = 'w500') => typeof path === 'string' && /^\/[\w./-]+$/.test(path) && !path.startsWith('//') ? `https://image.tmdb.org/t/p/${size}${path}` : '';
export const rating = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value).toFixed(1) : '—';
export const year = item => (item.release_date || item.first_air_date || '').slice(0, 4);
export const route = (path, query = {}) => `#${path}${Object.keys(query).length ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '' && v !== undefined && v !== null)).toString() : ''}`;

const paths = {
  play: '<path d="m9 5 11 7-11 7V5Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0l-1 1-1-1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4V3Z"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 3v18M16 3v18M3 8h5m-5 8h5m8-8h5m-5 8h5"/>',
};
export const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.film}</svg>`;
export function collectionAction(field, saved) {
  const collection = field === 'favorite' ? 'favorites' : 'watchlist';
  return { label: `${saved ? 'Remove from' : 'Add to'} ${collection}`,
    content: `${icon(field === 'favorite' ? 'heart' : saved ? 'check' : 'plus')}<span class="action-tooltip" aria-hidden="true">${saved ? 'Remove from' : 'Add to'} ${collection}</span>` };
}
function collectionButton(item, type, field, saved) {
  const { label, content } = collectionAction(field, saved);
  return `<button class="save-button${saved ? ' is-saved' : ''}" data-action="save" data-type="${type}" data-id="${item.id}" data-field="${field}" data-value="${!saved}" aria-label="${label}: ${escape(item.title || item.name || 'Untitled')}" aria-pressed="${saved}">${content}</button>`;
}
export function poster(item, type = 'movie', { removeFrom, reason = false, userRating = false, keywordSearch = false } = {}) {
  const name = item.title || item.name || 'Untitled';
  const src = imageUrl(item.poster_path || item.profile_path);
  const href = route(`/${type}/${item.id}`);
  const meta = type === 'person' ? item.known_for_department || 'Film & television' : `${year(item) || 'Date TBA'} · ${type === 'tv' ? 'TV show' : 'Movie'}`;
  let recommendation = '';
  if (reason && item.recommendation_basis === 'trending') recommendation = 'Trending this week on TMDb';
  else if (reason && item.reasons?.length) {
    const seed = item.reasons[0];
    recommendation = seed.relations?.includes('genre') ? `Shares a genre with ${seed.title}` : `Because you saved ${seed.title}`;
  }
  return `<article class="poster-card"><div class="poster-art"><a href="${escape(href)}" aria-label="View ${escape(name)}">
    ${src ? `<img src="${escape(src)}" alt="" loading="lazy" decoding="async">` : `<span class="poster-fallback">${icon(type === 'person' ? 'star' : 'film')}<span>${escape(name)}</span></span>`}
    </a>${type !== 'person' ? `<span class="score">${icon('star')}${rating(item.vote_average)}</span>
    <div class="poster-actions" aria-label="Save ${escape(name)}">${collectionButton(item, type, 'watchlist', removeFrom === 'watchlist')}${collectionButton(item, type, 'favorite', removeFrom === 'favorite')}</div>` : ''}</div>
    <a class="card-title" href="${escape(href)}">${escape(name)}</a><p class="card-meta">${escape(meta)}</p>
    ${keywordSearch && item.match_reasons?.length ? `<p class="recommendation-reason">Matched: ${escape(item.match_reasons.map(reason => ({ keyword: 'Setting / theme', overview: 'Description', title: 'Title' })[reason]).filter(Boolean).join(' · '))}</p>${item.matched_overview ? `<details class="recommendation-reason"><summary>Matching description</summary><p>${escape(item.matched_overview)}</p></details>` : ''}` : ''}
    ${userRating ? `<p class="recommendation-reason">Your TMDB rating: ${rating(item.rating)} / 10</p>` : ''}
    ${recommendation ? `<p class="recommendation-reason">${escape(recommendation)}</p>` : ''}</article>`;
}
export const grid = (items, type = 'movie', options) => `<div class="poster-grid${options?.paged ? ' paged-grid' : ''}">${items.map(item => poster(item, item.media_type === 'tv' ? 'tv' : type, options)).join('')}</div>`;
export function empty(title, description, action = '') {
  return `<div class="empty-state">${icon('film')}<h2>${escape(title)}</h2><p>${escape(description)}</p>${action}</div>`;
}
export const loading = () => '<div class="page-loading" role="status"><span class="spinner"></span><p>Setting the scene…</p></div>';
export function pager(data, path, params = {}) {
  params = { ...params, page_size: data.page_size ?? params.page_size };
  const page = Number(data.page) || 1;
  const total = Math.min(Number(data.total_pages) || 0, 500);
  if (total <= 1) return '';
  return `<nav class="pagination" aria-label="Results pages">${page > 1 ? `<a class="button secondary" href="${escape(route(path, { ...params, page: page - 1 }))}">Previous</a>` : '<span></span>'}
    <span>Page ${page} of ${total}</span>${page < total ? `<a class="button secondary" href="${escape(route(path, { ...params, page: page + 1 }))}">Next</a>` : '<span></span>'}</nav>`;
}
export const queryString = values => new URLSearchParams(Object.entries(values).filter(([, v]) => v !== '' && v !== undefined && v !== null)).toString();

export function tmdbReviewCards(items) {
  return items.map(review => {
    const content = String(review.content || '');
    const date = (review.updated_at || review.created_at || '').slice(0, 10);
    const score = typeof review.rating === 'number' && Number.isFinite(review.rating)
      ? `<span class="review-score">★ ${review.rating.toFixed(1)} <span class="muted">/ 10</span></span>` : '';
    const body = content.length > 700
      ? `<details class="review-full"><summary><span class="review-excerpt">${escape(content.slice(0, 700))}…</span><span class="text-link when-closed">Read full review</span><span class="text-link when-open">Show less</span></summary><p>${escape(content)}</p></details>`
      : `<p>${escape(content)}</p>`;
    const source = typeof review.id === 'string' && /^[\w-]{1,100}$/.test(review.id)
      ? `<a class="text-link" href="https://www.themoviedb.org/review/${encodeURIComponent(review.id)}" target="_blank" rel="noopener noreferrer">Read on TMDB ↗</a>` : '';
    return `<article class="review-card tmdb-review"><header><div><strong>${escape(review.author || 'TMDB member')}</strong>${date ? `<time>${escape(date)}</time>` : ''}</div>${score}</header>${body}${source}</article>`;
  }).join('');
}
