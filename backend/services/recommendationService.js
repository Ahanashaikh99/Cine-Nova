'use strict';
const tmdb = require('../tmdbClient');
const { libraryService } = require('./libraryService');
const { AuthError } = require('./authService');

const MAX_SOURCE_PAGES = 5;
const MAX_SEEDS = 10;
const CONCURRENCY = 4;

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

      async function readLibrary(field) {
        const movies = new Map();
        let totalPages = 1;
        let pagesRead = 0;
        for (let page = 1; page <= Math.min(Math.max(totalPages, 1), MAX_SOURCE_PAGES); page++) {
          const data = await library.list(uid, field, 'movie', { page, language, sortBy: 'created_at.desc' });
          totalPages = data.total_pages;
          pagesRead++;
          for (const movie of data.results) if (!movies.has(movie.id)) movies.set(movie.id, movie);
        }
        return { movies: [...movies.values()], metadata: { pages_read: pagesRead, total_pages: totalPages, truncated: totalPages > MAX_SOURCE_PAGES } };
      }
      // Always read both lists for exclusions, even when only one supplies recommendation seeds.
      const libraries = await Promise.allSettled([readLibrary('favorite'), readLibrary('watchlist')]);
      const failedLibrary = libraries.find(result => result.status === 'rejected');
      if (failedLibrary) throw failedLibrary.reason;
      const [favorites, watchlist] = libraries.map(result => result.value);
      const saved = new Map();
      for (const [name, data] of [['favorites', favorites], ['watchlist', watchlist]]) {
        for (const movie of data.movies) {
          const item = saved.get(movie.id) || { id: movie.id, title: movie.title, sources: [] };
          item.sources.push(name);
          saved.set(movie.id, item);
        }
      }
      // Alternate newest favorites/watchlist entries so a long list cannot starve the other.
      const queues = source === 'all' ? [favorites.movies, watchlist.movies]
        : [source === 'favorites' ? favorites.movies : watchlist.movies];
      const seeds = new Map();
      for (let i = 0; i < Math.max(...queues.map(queue => queue.length)) && seeds.size < MAX_SEEDS; i++) {
        for (const queue of queues) {
          if (queue[i] && seeds.size < MAX_SEEDS) seeds.set(queue[i].id, saved.get(queue[i].id));
        }
      }
      const tasks = [...seeds.values()].flatMap(seed => [
        { seed, method: 'getMovieRecommendations', relation: 'recommendation', weight: 1 },
        { seed, method: 'getSimilarMovies', relation: 'similar', weight: 0.5 },
      ]);
      const settled = await boundedSettled(tasks.map(task => () => client[task.method](task.seed.id, { page: 1, language })));
      const failedTasks = settled.filter(result => result.status === 'rejected');
      if (tasks.length && failedTasks.length === tasks.length) throw failedTasks[0].reason;

      const candidates = new Map();
      for (let index = 0; index < settled.length; index++) {
        const result = settled[index];
        if (result.status === 'rejected') continue;
        const { seed, relation, weight } = tasks[index];
        const seen = new Set();
        result.value.results.forEach((movie, rank) => {
          if (saved.has(movie.id) || seen.has(movie.id)) return;
          seen.add(movie.id);
          const entry = candidates.get(movie.id) || { movie, score: 0, reasons: new Map() };
          // Weighted reciprocal rank: favorite signals count twice; multiple seeds reinforce a film.
          const favoriteSignal = source !== 'watchlist' && seed.sources.includes('favorites');
          entry.score += (favoriteSignal ? 2 : 1) * weight / (60 + rank + 1);
          const reason = entry.reasons.get(seed.id) || { ...seed, relations: [] };
          reason.relations.push(relation);
          entry.reasons.set(seed.id, reason);
          candidates.set(movie.id, entry);
        });
      }
      const ordered = [...candidates.values()].sort((a, b) => b.score - a.score
        || (b.movie.vote_count ?? 0) - (a.movie.vote_count ?? 0) || a.movie.id - b.movie.id);
      const exclusionsComplete = !favorites.metadata.truncated && !watchlist.metadata.truncated;
      return {
        source, language, page, page_size: pageSize, total_pages: Math.ceil(ordered.length / pageSize), total_results: ordered.length,
        results: ordered.slice((page - 1) * pageSize, page * pageSize).map(entry => ({ ...entry.movie,
          recommendation_score: Number(entry.score.toFixed(8)), reasons: [...entry.reasons.values()] })),
        based_on: [...seeds.values()], reason: seeds.size === 0 ? 'EMPTY_SOURCE' : ordered.length === 0 ? 'NO_MATCHES' : null,
        partial: !exclusionsComplete || failedTasks.length > 0, exclusions_complete: exclusionsComplete,
        library: { favorites: favorites.metadata, watchlist: watchlist.metadata },
        failed_requests: failedTasks.length,
      };
    },
  };
}
module.exports = { createRecommendationService, MAX_SOURCE_PAGES, MAX_SEEDS, CONCURRENCY };
