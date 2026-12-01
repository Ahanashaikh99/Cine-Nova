'use strict';
const tmdb = require('../tmdbClient');
const { libraryService } = require('./libraryService');
const { AuthError } = require('./authService');
const { fillMissingType } = require('./recommendationFallback');

const MAX_SOURCE_PAGES = 5;
const MAX_SEEDS = 10;
const CONCURRENCY = 4;
const mediaKey = item => `${item.media_type}:${item.id}`;
const COLLECTIONS = [
  { field: 'favorite', source: 'favorites', type: 'movie', key: 'favorites' },
  { field: 'favorite', source: 'favorites', type: 'tv', key: 'tv_favorites' },
  { field: 'watchlist', source: 'watchlist', type: 'movie', key: 'watchlist' },
  { field: 'watchlist', source: 'watchlist', type: 'tv', key: 'tv_watchlist' },
];

function integer(value, name, max) {
  if (!['string', 'number'].includes(typeof value) || (typeof value === 'string' && !value.trim())) throw new AuthError(400, 'INVALID_ARGUMENT', `${name} must be an integer`);
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new AuthError(400, 'INVALID_ARGUMENT', `${name} must be between 1 and ${max}`);
  return n;
}
async function boundedSettled(jobs) {
  const results = new Array(jobs.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
    while (cursor < jobs.length) {
      const index = cursor++;
      try { results[index] = { status: 'fulfilled', value: await jobs[index]() }; }
      catch (reason) { results[index] = { status: 'rejected', reason }; }
    }
  }));
  return results;
}

function createRecommendationService({ client = tmdb, library = libraryService } = {}) {
  return {
    async recommend(uid, options = {}) {
      if (!options || typeof options !== 'object' || Array.isArray(options)
        || Object.keys(options).some(key => !['source', 'page', 'page_size', 'language'].includes(key))) {
        throw new AuthError(400, 'INVALID_ARGUMENT', 'Allowed options: source, page, page_size, language');
      }
      const { source = 'all', language = 'en-US' } = options;
      if (!['all', 'favorites', 'watchlist'].includes(source)) throw new AuthError(400, 'INVALID_ARGUMENT', 'source must be all, favorites or watchlist');
      if (typeof language !== 'string' || !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(language)) throw new AuthError(400, 'INVALID_ARGUMENT', 'language must be like en-US or ko-KR');
      const page = integer(options.page ?? 1, 'page', 500);
      const pageSize = integer(options.page_size ?? 20, 'page_size', 50);

      async function readLibrary(collection) {
        const items = new Map();
        let totalPages = 1;
        let pagesRead = 0;
        for (let page = 1; page <= Math.min(Math.max(totalPages, 1), MAX_SOURCE_PAGES); page++) {
          const data = await library.list(uid, collection.field, collection.type, { page, language, sortBy: 'created_at.desc' });
          totalPages = data.total_pages;
          pagesRead++;
          for (const item of data.results) if (!items.has(item.id)) items.set(item.id, { ...item, media_type: collection.type });
        }
        return { ...collection, items: [...items.values()], metadata: { pages_read: pagesRead, total_pages: totalPages, truncated: totalPages > MAX_SOURCE_PAGES } };
      }
      // Read all four lists for exclusions, regardless of which source supplies seeds.
      const libraries = await Promise.allSettled(COLLECTIONS.map(readLibrary));
      const failedLibrary = libraries.find(result => result.status === 'rejected');
      if (failedLibrary) throw failedLibrary.reason;
      const collections = libraries.map(result => result.value);
      const saved = new Map();
      const savedGenres = new Map();
      for (const collection of collections) {
        for (const entry of collection.items) {
          const key = mediaKey(entry);
          if (Array.isArray(entry.genre_ids) && entry.genre_ids.length) savedGenres.set(key, entry.genre_ids);
          const item = saved.get(key) || { id: entry.id, media_type: entry.media_type, title: entry.title || entry.name, sources: [] };
          item.sources.push(collection.source);
          saved.set(key, item);
        }
      }
      // Alternate sources and media types so a long list cannot starve another.
      const queues = collections.filter(collection => source === 'all' || collection.source === source).map(collection => collection.items);
      const seeds = new Map();
      for (let i = 0; i < Math.max(...queues.map(queue => queue.length)) && seeds.size < MAX_SEEDS; i++) {
        for (const queue of queues) {
          if (queue[i] && seeds.size < MAX_SEEDS) seeds.set(mediaKey(queue[i]), saved.get(mediaKey(queue[i])));
        }
      }
      const tasks = [...seeds.values()].flatMap(seed => [
        { seed, method: seed.media_type === 'tv' ? 'getTvRecommendations' : 'getMovieRecommendations', relation: 'recommendation', weight: 1 },
        { seed, method: seed.media_type === 'tv' ? 'getSimilarTv' : 'getSimilarMovies', relation: 'similar', weight: 0.5 },
      ]);
      const settled = await boundedSettled(tasks.map(task => () => client[task.method](task.seed.id, { page: 1, language })));
      const failedTasks = settled.filter(result => result.status === 'rejected');

      const candidates = new Map();
      for (let index = 0; index < settled.length; index++) {
        const result = settled[index];
        if (result.status === 'rejected') continue;
        const { seed, relation, weight } = tasks[index];
        const seen = new Set();
        result.value.results.forEach((resultItem, rank) => {
          const item = { ...resultItem, media_type: seed.media_type };
          const key = mediaKey(item);
          if (saved.has(key) || seen.has(key)) return;
          seen.add(key);
          const entry = candidates.get(key) || { item, score: 0, reasons: new Map() };
          // Weighted reciprocal rank: favorite signals count twice; multiple seeds reinforce a title.
          const favoriteSignal = source !== 'watchlist' && seed.sources.includes('favorites');
          entry.score += (favoriteSignal ? 2 : 1) * weight / (60 + rank + 1);
          const reason = entry.reasons.get(mediaKey(seed)) || { ...seed, relations: [] };
          reason.relations.push(relation);
          entry.reasons.set(mediaKey(seed), reason);
          candidates.set(key, entry);
        });
      }
      const ranked = [...candidates.values()].sort((a, b) => b.score - a.score
        || (b.item.vote_count ?? 0) - (a.item.vote_count ?? 0)
        || a.item.media_type.localeCompare(b.item.media_type) || a.item.id - b.item.id);
      // Preserve ranking within each type while showing both types before pagination.
      const groups = await Promise.all(['movie', 'tv'].map(async type => {
        const results = ranked.filter(entry => entry.item.media_type === type).map(entry => ({
          ...entry.item, recommendation_score: Number(entry.score.toFixed(8)), reasons: [...entry.reasons.values()],
        }));
        if (results.length || !seeds.size) return { results, failures: 0 };
        return fillMissingType({ type, seeds, savedGenres, saved, source, language, client });
      }));
      const failedRequests = failedTasks.length + groups.reduce((sum, group) => sum + group.failures, 0);
      const ordered = [];
      for (let i = 0; i < Math.max(...groups.map(group => group.results.length)); i++) {
        for (const group of groups) if (group.results[i]) ordered.push(group.results[i]);
      }
      if (!ordered.length && failedTasks.length && failedTasks.length === tasks.length) throw failedTasks[0].reason;
      const exclusionsComplete = collections.every(collection => !collection.metadata.truncated);
      return {
        source, language, page, page_size: pageSize, total_pages: Math.ceil(ordered.length / pageSize), total_results: ordered.length,
        results: ordered.slice((page - 1) * pageSize, page * pageSize),
        based_on: [...seeds.values()], reason: seeds.size === 0 ? 'EMPTY_SOURCE' : ordered.length === 0 ? 'NO_MATCHES' : null,
        partial: !exclusionsComplete || failedRequests > 0, exclusions_complete: exclusionsComplete,
        library: Object.fromEntries(collections.map(collection => [collection.key, collection.metadata])),
        failed_requests: failedRequests,
      };
    },
  };
}
module.exports = { createRecommendationService, MAX_SOURCE_PAGES, MAX_SEEDS, CONCURRENCY };
