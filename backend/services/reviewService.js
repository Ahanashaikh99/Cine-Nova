'use strict';
const { createHash } = require('node:crypto');
const tmdb = require('../tmdbClient');
const { AuthError } = require('./authService');
const { createReviewStore } = require('./reviewStore');

const invalid = message => { throw new AuthError(400, 'INVALID_ARGUMENT', message); };
function title(mediaType, rawId) {
  if (!['movie', 'tv'].includes(mediaType)) invalid('mediaType must be movie or tv');
  if (!['string', 'number'].includes(typeof rawId) || !/^\d+$/.test(String(rawId))) invalid('tmdbId must be a positive integer');
  const tmdbId = Number(rawId);
  if (!Number.isInteger(tmdbId) || tmdbId < 1 || tmdbId > 2147483647) invalid('tmdbId must be a positive 32-bit integer');
  return { mediaType, tmdbId };
}
function publicReview(review) {
  return { id: review.id, userName: review.userName, mediaType: review.mediaType, tmdbId: review.tmdbId,
    title: review.title, posterPath: review.posterPath, rating: review.rating, text: review.text,
    createdAt: new Date(review.createdAt).toISOString(), updatedAt: new Date(review.updatedAt).toISOString() };
}
function pagination(options, scope) {
  if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(key => !['limit', 'cursor'].includes(key))) invalid('Allowed options: limit, cursor');
  const raw = options.limit ?? 20;
  if (!['string', 'number'].includes(typeof raw) || !/^\d+$/.test(String(raw))) invalid('limit must be an integer');
  const limit = Number(raw);
  if (limit < 1 || limit > 50) invalid('limit must be between 1 and 50');
  let cursor;
  if (options.cursor !== undefined) {
    try {
      if (typeof options.cursor !== 'string' || options.cursor.length > 1024 || !/^[\w-]+$/.test(options.cursor)) throw new Error();
      cursor = JSON.parse(Buffer.from(options.cursor, 'base64url').toString('utf8'));
      if (cursor.scope !== scope || !Number.isSafeInteger(cursor.createdAt) || cursor.createdAt < 0 || cursor.createdAt > 8640000000000000
        || typeof cursor.id !== 'string' || !/^[a-f0-9]{64}$/.test(cursor.id)) throw new Error();
    } catch { invalid('Invalid cursor for this review list'); }
  }
  return { limit, cursor };
}
function createReviewService({ store = createReviewStore(), client = tmdb } = {}) {
  async function list(filter, options) {
    const scope = createHash('sha256').update(JSON.stringify(filter)).digest('hex');
    const { limit, cursor } = pagination(options, scope);
    const rows = await store.list(filter, limit, cursor);
    const hasMore = rows.length > limit;
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return { results: shown.map(publicReview), has_more: hasMore,
      next_cursor: hasMore ? Buffer.from(JSON.stringify({ scope, createdAt: last.createdAt, id: last.id })).toString('base64url') : null };
  }
  return {
    async save(user, type, rawId, input) {
      const { mediaType, tmdbId } = title(type, rawId);
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['rating', 'text'].includes(key))) invalid('Allowed fields: rating, text');
      if (typeof input.rating !== 'number' || !Number.isFinite(input.rating) || input.rating < 1 || input.rating > 10 || !Number.isInteger(input.rating * 2)) invalid('rating must be a number from 1 to 10 in 0.5 increments');
      const text = input.text === undefined ? '' : input.text;
      if (typeof text !== 'string' || [...text].length > 5000) invalid('text must be a string of at most 5000 characters');
      // Validate the title before creating local data. No TMDb user session is required.
      const details = await (mediaType === 'movie' ? client.getMovieDetails(tmdbId) : client.getTvDetails(tmdbId));
      const result = await store.save(user.uid, mediaType, tmdbId, {
        rating: input.rating, text: text.trim(), userName: typeof user.name === 'string' && user.name.trim() ? user.name.trim().slice(0, 100) : 'Member',
        title: mediaType === 'movie' ? details.title : details.name, posterPath: details.poster_path ?? null,
      });
      return { created: result.created, review: publicReview(result.review) };
    },
    async remove(uid, type, rawId) {
      const { mediaType, tmdbId } = title(type, rawId);
      await store.remove(uid, mediaType, tmdbId);
    },
    async getOwn(uid, type, rawId) {
      const { mediaType, tmdbId } = title(type, rawId);
      const review = await store.getOwn(uid, mediaType, tmdbId);
      return { review: review ? publicReview(review) : null };
    },
    async summary(type, rawId) {
      const { mediaType, tmdbId } = title(type, rawId);
      const stats = await store.summary(mediaType, tmdbId);
      return { mediaType, tmdbId, count: stats.count, average_rating: stats.count ? Number((stats.ratingSum / stats.count).toFixed(2)) : null, rating_scale: 10 };
    },
    async listTitle(type, rawId, options = {}) { return list(title(type, rawId), options); },
    async listMine(uid, options = {}) { return list({ userId: uid }, options); },
  };
}
module.exports = { createReviewService };
