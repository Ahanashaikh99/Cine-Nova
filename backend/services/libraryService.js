'use strict';
const tmdb = require('../tmdbClient');
const { createLibraryStore } = require('./libraryStore');
const { AuthError } = require('./authService');

const invalid = message => { throw new AuthError(400, 'INVALID_ARGUMENT', message); };
function scope(field, type) {
  if (!['favorite', 'watchlist'].includes(field) || !['movie', 'tv'].includes(type)) invalid('Invalid collection or media type');
}
function language(value = 'en-US') {
  if (typeof value !== 'string' || !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(value)) invalid('language must be like en-US or ko-KR');
  return value;
}
function object(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) invalid(`Allowed fields: ${allowed.join(', ')}`);
}
function integer(value, max, name) {
  if (!['string', 'number'].includes(typeof value) || !/^\d+$/.test(String(value))) invalid(`${name} must be an integer`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > max) invalid(`${name} is out of range`);
  return number;
}
function summary(data, type, id) {
  return { id, media_type: type,
    ...(type === 'movie' ? { title: data.title, release_date: data.release_date ?? null } : { name: data.name, first_air_date: data.first_air_date ?? null }),
    poster_path: data.poster_path ?? null, backdrop_path: data.backdrop_path ?? null, overview: data.overview ?? '',
    vote_average: data.vote_average ?? null, vote_count: data.vote_count ?? 0,
    genre_ids: data.genre_ids ?? (data.genres ?? []).map(genre => genre.id),
  };
}
function createLibraryService({ store = createLibraryStore(), client = tmdb } = {}) {
  return {
    async set(uid, field, input) {
      object(input, ['media_type', 'media_id', field, 'language']);
      const type = input.media_type;
      scope(field, type);
      const id = integer(input.media_id, 2147483647, 'media_id');
      if (typeof input[field] !== 'boolean') invalid(`${field} must be a boolean`);
      const locale = language(input.language);
      if (input[field]) {
        // Only catalog reads use the server's TMDb key. Never write to a TMDb account.
        const data = await client[type === 'movie' ? 'getMovieDetails' : 'getTvDetails'](id, { language: locale });
        await store.save(uid, field, type, id, summary(data, type, id));
      } else {
        // Removal still works when TMDb is unavailable or a title no longer exists.
        await store.remove(uid, field, type, id);
      }
      return { success: true, media_type: type, media_id: id, [field]: input[field] };
    },
    async list(uid, field, type, options = {}) {
      if (type === 'all') {
        if (!['favorite', 'watchlist'].includes(field)) invalid('Invalid collection or media type');
      } else {
        scope(field, type);
      }
      object(options, ['page', 'sortBy', 'language']);
      language(options.language);
      const page = integer(options.page ?? 1, 500, 'page');
      const sortBy = options.sortBy ?? 'created_at.desc';
      if (!['created_at.asc', 'created_at.desc'].includes(sortBy)) invalid('Invalid sort order');
      return type === 'all' ? store.listAll(uid, field, { page, sortBy }) : store.list(uid, field, type, { page, sortBy });
    },
  };
}
const libraryService = createLibraryService();
module.exports = { createLibraryService, libraryService };
