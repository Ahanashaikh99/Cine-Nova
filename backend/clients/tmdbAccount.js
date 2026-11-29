'use strict';

// All 11 v3 ACCOUNT endpoints. These requests are deliberately never cached.
const LISTS = {
  getFavoriteMovies: ['favorite/movies', 'movie'],
  getFavoriteTv: ['favorite/tv', 'tv'],
  getAccountLists: ['lists', 'list'],
  getRatedMovies: ['rated/movies', 'movie', true],
  getRatedTv: ['rated/tv', 'tv', true],
  getRatedTvEpisodes: ['rated/tv/episodes', 'episode', true],
  getWatchlistMovies: ['watchlist/movies', 'movie'],
  getWatchlistTv: ['watchlist/tv', 'tv'],
};
const ACCOUNT_METHODS = ['createRequestToken', 'createSession', 'deleteSession', 'getAccountDetails', 'addFavorite', 'addToWatchlist', ...Object.keys(LISTS)];

function createAccountMethods({ request, number, language, optionsObject, invalid, badResponse }) {
  const secret = (value, name) => {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,512}$/.test(value)) invalid(`${name} is required and must be a token string`);
    return value;
  };
  const id = value => number(value, 'ID', 1, 2147483647, true);
  const call = (path, params = {}, method = 'GET', body) => request(path, params, 'account', { method, body, privateRequest: true });
  const sessionParams = sessionId => ({ session_id: secret(sessionId, 'sessionId') });
  const mutationResult = data => {
    if (!Number.isInteger(data.status_code) || ![1, 12, 13].includes(data.status_code)) badResponse();
    return { success: true, status_code: data.status_code };
  };
  async function update(accountId, sessionId, input, field) {
    optionsObject(input, ['media_type', 'media_id', field]);
    if (!['movie', 'tv'].includes(input.media_type)) invalid('media_type must be movie or tv');
    if (typeof input[field] !== 'boolean') invalid(`${field} must be a boolean`);
    return mutationResult(await call(`/account/${id(accountId)}/${field}`, sessionParams(sessionId), 'POST', {
      media_type: input.media_type, media_id: id(input.media_id), [field]: input[field],
    }));
  }
  const methods = {
    async createRequestToken() {
      const data = await call('/authentication/token/new');
      if (data.success !== true || typeof data.request_token !== 'string' || !/^[a-zA-Z0-9_-]{1,512}$/.test(data.request_token)
        || typeof data.expires_at !== 'string' || !Number.isFinite(Date.parse(data.expires_at))) badResponse();
      return { request_token: data.request_token, expires_at: data.expires_at };
    },
    async createSession(requestToken) {
      const data = await call('/authentication/session/new', {}, 'POST', { request_token: secret(requestToken, 'requestToken') });
      if (data.success !== true || typeof data.session_id !== 'string' || !/^[a-zA-Z0-9_-]{1,512}$/.test(data.session_id)) badResponse();
      return { session_id: data.session_id };
    },
    async deleteSession(sessionId) {
      const data = await call('/authentication/session', {}, 'DELETE', sessionParams(sessionId));
      if (data.success !== true) badResponse();
      return { success: true };
    },
    async getAccountDetails(sessionId, accountId) {
      // Omitting the account ID resolves the owner of the approved session.
      const data = await call(accountId === undefined ? '/account' : `/account/${id(accountId)}`, sessionParams(sessionId));
      if (!Number.isInteger(data.id) || data.id < 1 || typeof data.username !== 'string') badResponse();
      return {
        id: data.id, username: data.username, name: data.name ?? '',
        iso_639_1: data.iso_639_1 ?? null, iso_3166_1: data.iso_3166_1 ?? null,
        include_adult: data.include_adult === true,
        avatar: { gravatar: { hash: data.avatar?.gravatar?.hash ?? null }, tmdb: { avatar_path: data.avatar?.tmdb?.avatar_path ?? null } },
      };
    },
    addFavorite: (accountId, sessionId, input) => update(accountId, sessionId, input, 'favorite'),
    addToWatchlist: (accountId, sessionId, input) => update(accountId, sessionId, input, 'watchlist'),
  };
  for (const [name, [path, kind, rated]] of Object.entries(LISTS)) {
    methods[name] = async (accountId, sessionId, options = {}) => {
      optionsObject(options, kind === 'list' ? ['page'] : ['page', 'language', 'sortBy']);
      const params = { ...sessionParams(sessionId), page: number(options.page ?? 1, 'page', 1, 500, true) };
      if (kind !== 'list') {
        params.language = language(options.language);
        params.sort_by = options.sortBy ?? 'created_at.asc';
        if (!['created_at.asc', 'created_at.desc'].includes(params.sort_by)) invalid('sortBy must be created_at.asc or created_at.desc');
      }
      const data = await call(`/account/${id(accountId)}/${path}`, params);
      if (!Number.isInteger(data.page) || !Number.isInteger(data.total_pages) || !Number.isInteger(data.total_results)
        || !Array.isArray(data.results)) badResponse();
      const results = data.results.map(item => {
        if (!item || !Number.isInteger(item.id) || typeof item[kind === 'movie' ? 'title' : 'name'] !== 'string') badResponse();
        if (rated && (typeof item.rating !== 'number' || item.rating < 0 || item.rating > 10)) badResponse();
        if (kind === 'list') return {
          id: item.id, name: item.name, description: item.description ?? '', poster_path: item.poster_path ?? null,
          item_count: item.item_count ?? 0, favorite_count: item.favorite_count ?? 0,
          iso_639_1: item.iso_639_1 ?? null, list_type: item.list_type ?? null,
        };
        const result = {
          id: item.id, media_type: kind === 'episode' ? 'tv_episode' : kind,
          overview: item.overview ?? '', vote_average: item.vote_average ?? null, vote_count: item.vote_count ?? 0,
          ...(rated ? { rating: item.rating } : {}),
        };
        if (kind === 'episode') return {
          ...result, name: item.name, air_date: item.air_date || null, still_path: item.still_path ?? null,
          episode_number: item.episode_number ?? null, season_number: item.season_number ?? null, show_id: item.show_id ?? null,
        };
        return {
          ...result, poster_path: item.poster_path ?? null, genre_ids: item.genre_ids ?? [],
          ...(kind === 'movie' ? { title: item.title, release_date: item.release_date || null }
            : { name: item.name, first_air_date: item.first_air_date || null }),
        };
      });
      return { page: data.page, total_pages: data.total_pages, total_results: data.total_results, results };
    };
  }
  return methods;
}

module.exports = { createAccountMethods, ACCOUNT_METHODS };
