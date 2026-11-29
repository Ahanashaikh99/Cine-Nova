'use strict';
const NodeCache = require('node-cache');
const SORTS = ['relevance', 'vote_average', 'popularity'];
function searchSort(value = 'relevance', invalid) {
  if (!SORTS.includes(value)) invalid('sort must be relevance, vote_average or popularity');
  return value;
}
const metric = value => typeof value === 'number' && Number.isFinite(value) ? value : -1;
function sortResults(results, sort) {
  if (sort === 'relevance') return results.slice();
  // Stable sorting preserves relevance for ties; unrated/missing values go last.
  const score = item => sort === 'vote_average' && !(item.vote_count > 0) ? -1 : metric(item[sort]);
  return results.slice().sort((a, b) => (sort === 'vote_average' ? Number(b.vote_count >= 30) - Number(a.vote_count >= 30) : 0)
    || score(b) - score(a)
    || (sort === 'vote_average' ? metric(b.vote_count) - metric(a.vote_count) : 0));
}

// TMDb title search has no sort parameter. Collect its accessible results once,
// then sort the complete snapshot before slicing any 20-item API pages.
function createSearchPages() {
  const cache = new NodeCache({ stdTTL: 300, checkperiod: 0, useClones: true });
  const pending = new Map();
  let generation = 0;
  async function collect(fetchPage) {
    const first = await fetchPage(1);
    const total = Math.min(first.total_pages, 500);
    const pages = [first];
    let cursor = 2;
    let failure;
    await Promise.all(Array.from({ length: Math.min(4, Math.max(0, total - 1)) }, async () => {
      while (!failure && cursor <= total) {
        const number = cursor++;
        try { pages[number - 1] = await fetchPage(number); }
        catch (error) { failure = error; }
      }
    }));
    if (failure) throw failure;
    const items = new Map();
    for (const data of pages) for (const item of data.results) {
      const key = `${item.media_type || 'movie'}:${item.id}`;
      if (!items.has(key)) items.set(key, item);
    }
    return { results: [...items.values()], truncated: first.total_pages > 500, partial: first.total_pages > 500 };
  }
  return {
    clear() { generation++; cache.flushAll(); pending.clear(); },
    async page(cacheKey, fetchPage, page, sort) {
      if (sort === 'relevance') return fetchPage(page);
      let snapshot = cache.get(cacheKey);
      if (!snapshot) {
        if (!pending.has(cacheKey)) {
          const started = generation;
          pending.set(cacheKey, collect(fetchPage).then(data => {
            if (generation === started) {
              if (cache.keys().length >= 20) cache.del(cache.keys()[0]);
              cache.set(cacheKey, data);
            }
            return data;
          }));
        }
        const work = pending.get(cacheKey);
        try { snapshot = await work; }
        finally { if (pending.get(cacheKey) === work) pending.delete(cacheKey); }
      }
      const results = sortResults(snapshot.results, sort);
      return structuredClone({ page, sort, total_pages: Math.ceil(results.length / 20), total_results: results.length,
        partial: snapshot.partial, truncated: snapshot.truncated, results: results.slice((page - 1) * 20, page * 20) });
    },
  };
}
module.exports = { searchSort, sortResults, createSearchPages };
