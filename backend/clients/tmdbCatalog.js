'use strict';
const { searchSort } = require('./searchSort');

const CATALOG_METHODS = ['searchPeople', 'getPersonDetails', 'getPersonCredits', 'searchTv', 'getTvDetails',
  'getTrendingMovies', 'getRegionalPopularMovies', 'getNowPlayingMovies', 'getUpcomingMovies', 'getSimilarMovies', 'getMovieRecommendations',
  'getMovieReviews', 'getTvReviews', 'getTrendingTv', 'getTrendingAll', 'getNowPlayingTv', 'getUpcomingTv', 'discoverTv', 'getTvGenres',
  'getTvRecommendations', 'getSimilarTv'];

function createCatalogMethods({ request, number, language, optionsObject, invalid, badResponse, movieSummary, searchPages }) {
  const id = value => number(value, 'ID', 1, 2147483647, true);
  const named = value => value && Number.isInteger(value.id) && value.id > 0 && typeof value.name === 'string';
  const media = (value, type) => value && Number.isInteger(value.id) && value.id > 0
    && typeof value[type === 'movie' ? 'title' : 'name'] === 'string';
  const array = (items, check) => Array.isArray(items) && items.every(check);
  const mixedMedia = item => item && ['movie', 'tv'].includes(item.media_type) && media(item, item.media_type);
  const queryText = query => {
    if (typeof query !== 'string' || !query.trim() || query.trim().length > 500) invalid('query must contain 1 to 500 characters');
    return query.trim();
  };
  function paging(options, extra = []) {
    optionsObject(options, ['page', 'language', ...extra]);
    return { page: number(options.page ?? 1, 'page', 1, 500, true), language: language(options.language) };
  }
  function detailOptions(options) {
    optionsObject(options, ['language']);
    return { language: language(options.language) };
  }
  const validatePage = check => data => {
    if (!Number.isInteger(data.page) || data.page < 1 || !Number.isInteger(data.total_pages) || data.total_pages < 0
      || !Number.isInteger(data.total_results) || data.total_results < 0 || !array(data.results, check)) badResponse();
  };
  const posterUrl = path => path ? `https://image.tmdb.org/t/p/w500${path}` : null;
  function summary(item, type) {
    const common = { media_type: type, poster_url: posterUrl(item.poster_path), backdrop_path: item.backdrop_path ?? null };
    if (type === 'movie') return { ...movieSummary(item), ...common };
    return {
      ...common, id: item.id, name: item.name, original_name: item.original_name ?? item.name,
      overview: item.overview ?? '', poster_path: item.poster_path ?? null, first_air_date: item.first_air_date || null,
      vote_average: item.vote_average ?? null, vote_count: item.vote_count ?? 0,
      popularity: item.popularity ?? null,
      genre_ids: item.genre_ids ?? (item.genres ?? []).map(g => g.id), origin_country: item.origin_country ?? [],
    };
  }
  function pageResult(data, normalize) {
    return { page: data.page, total_pages: data.total_pages, total_results: data.total_results,
      results: data.results.filter(item => item.adult !== true).map(normalize) };
  }
  const personSummary = person => ({
    id: person.id, name: person.name, original_name: person.original_name ?? person.name,
    known_for_department: person.known_for_department ?? null, profile_path: person.profile_path ?? null,
    profile_url: posterUrl(person.profile_path), popularity: person.popularity ?? 0,
  });
  const video = v => v && typeof v.type === 'string' && typeof v.site === 'string' && typeof v.key === 'string';
  function trailers(videos) {
    return videos.filter(v => v.type === 'Trailer' && v.site === 'YouTube' && v.key)
      .map(v => ({ id: v.id, name: v.name, key: v.key, site: v.site, type: v.type, official: v.official === true,
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(v.key)}` }))
      .sort((a, b) => Number(b.official) - Number(a.official));
  }
  async function movieList(endpoint, options, regional = false) {
    const params = paging(options, regional ? ['region'] : []);
    if (regional && options.region !== undefined) {
      if (typeof options.region !== 'string' || !/^[A-Z]{2}$/.test(options.region)) invalid('region must be a two-letter uppercase country code, e.g. KR');
      params.region = options.region;
    }
    const data = await request(endpoint, params, data => {
      validatePage(item => media(item, 'movie'))(data);
      if (data.dates !== undefined && (!data.dates || typeof data.dates.minimum !== 'string' || typeof data.dates.maximum !== 'string')) badResponse();
    });
    return { ...pageResult(data, item => summary(item, 'movie')),
      ...(data.dates ? { dates: { minimum: data.dates.minimum, maximum: data.dates.maximum } } : {}) };
  }
  async function tvList(endpoint, params) {
    const data = await request(endpoint, params, validatePage(item => media(item, 'tv')));
    return pageResult(data, item => summary(item, 'tv'));
  }
  async function reviews(type, mediaId, options) {
    mediaId = id(mediaId);
    optionsObject(options, ['page', 'language', 'limit']);
    const limit = number(options.limit ?? 20, 'limit', 10, 20, true);
    if (![10, 20].includes(limit)) invalid('limit must be 10 or 20');
    const page = number(options.page ?? 1, 'page', 1, limit === 10 ? 1000 : 500, true);
    // TMDb supplies 20 reviews per page. Both halves reuse the same cached request.
    const params = { page: Math.ceil(page * limit / 20), language: language(options.language) };
    const offset = ((page - 1) * limit) % 20;
    const requestedLanguage = params.language;
    const validate = data => {
      validatePage(item => item && typeof item.id === 'string' && /^[\w-]{1,100}$/.test(item.id)
        && typeof item.author === 'string' && typeof item.content === 'string')(data);
      if (data.id !== mediaId) badResponse();
    };
    let data = await request(`/${type}/${mediaId}/reviews`, params, validate);
    if (data.total_results === 0 && params.language !== 'en-US') {
      params.language = 'en-US';
      data = await request(`/${type}/${mediaId}/reviews`, params, validate);
    }
    const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
    return { id: mediaId, source: 'tmdb', page, page_size: limit,
      total_pages: limit === 10 ? Math.ceil(data.total_results / 10) : data.total_pages, total_results: data.total_results,
      language: params.language, requested_language: requestedLanguage, fallback_language: params.language !== requestedLanguage,
      results: data.results.slice(offset, offset + limit).map(item => ({ id: item.id, author: item.author, content: item.content,
        rating: typeof item.author_details?.rating === 'number' && Number.isFinite(item.author_details.rating)
          && item.author_details.rating >= 0 && item.author_details.rating <= 10 ? item.author_details.rating : null,
        created_at: date(item.created_at), updated_at: date(item.updated_at),
        url: `https://www.themoviedb.org/review/${encodeURIComponent(item.id)}`,
      })) };
  }
  return {
    // Movies and TV shows together. TMDb also returns people in this feed, which are dropped.
    async getTrendingAll(timeWindow = 'day', options = {}) {
      if (!['day', 'week'].includes(timeWindow)) invalid('timeWindow must be day or week');
      const data = await request(`/trending/all/${timeWindow}`, paging(options), validatePage(item =>
        (['movie', 'tv'].includes(item.media_type) ? media(item, item.media_type) : item.media_type === 'person')));
      const results = data.results.filter(item => item.media_type === 'movie' || item.media_type === 'tv');
      return pageResult({ ...data, results }, item => summary(item, item.media_type));
    },
    async getTrendingTv(timeWindow = 'day', options = {}) {
      if (!['day', 'week'].includes(timeWindow)) invalid('timeWindow must be day or week');
      return tvList(`/trending/tv/${timeWindow}`, paging(options));
    },
    getNowPlayingTv: (options = {}) => tvList('/tv/on_the_air', paging(options)),
    getTvRecommendations: (seriesId, options = {}) => tvList(`/tv/${id(seriesId)}/recommendations`, paging(options)),
    getSimilarTv: (seriesId, options = {}) => tvList(`/tv/${id(seriesId)}/similar`, paging(options)),
    async getUpcomingTv(options = {}) {
      const params = paging(options);
      const tomorrow = new Date();
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      // TV has no upcoming endpoint: select series whose premiere is still ahead.
      return tvList('/discover/tv', { ...params, include_adult: false, include_null_first_air_dates: false,
        'first_air_date.gte': tomorrow.toISOString().slice(0, 10), sort_by: 'first_air_date.asc' });
    },
    async discoverTv(options = {}) {
      const params = paging(options, ['genreIds', 'genreMode', 'year', 'minRating', 'minVoteCount', 'sortBy']);
      const sortBy = options.sortBy ?? 'popularity.desc';
      if (!/^(popularity|vote_average|first_air_date)\.(asc|desc)$/.test(sortBy) || typeof sortBy !== 'string') invalid('Unsupported sortBy');
      const mode = options.genreMode ?? 'and';
      if (!['and', 'or'].includes(mode)) invalid('genreMode must be and or or');
      let genres;
      if (options.genreIds !== undefined) {
        if (!Array.isArray(options.genreIds)) invalid('genreIds must be an array');
        genres = [...new Set(options.genreIds.map(g => number(g, 'genre ID', 1, 2147483647, true)))].sort((a, b) => a - b).join(mode === 'and' ? ',' : '|') || undefined;
      }
      return tvList('/discover/tv', { ...params, include_adult: false, with_genres: genres, sort_by: sortBy,
        first_air_date_year: options.year === undefined ? undefined : number(options.year, 'year', 1000, 9999, true),
        'vote_average.gte': options.minRating === undefined ? undefined : number(options.minRating, 'minRating', 0, 10),
        'vote_count.gte': options.minVoteCount === undefined ? undefined : number(options.minVoteCount, 'minVoteCount', 0, 2147483647, true),
      });
    },
    async getTvGenres(options = {}) {
      const data = await request('/genre/tv/list', detailOptions(options), data => {
        if (!array(data.genres, named)) badResponse();
      });
      return { genres: data.genres.map(({ id, name }) => ({ id, name })) };
    },
    getMovieReviews: (movieId, options = {}) => reviews('movie', movieId, options),
    getTvReviews: (seriesId, options = {}) => reviews('tv', seriesId, options),
    async searchPeople(query, options = {}) {
      const params = { ...paging(options), query: queryText(query), include_adult: false };
      const data = await request('/search/person', params, validatePage(person => named(person) && array(person.known_for, mixedMedia)));
      return pageResult(data, person => ({ ...personSummary(person),
        known_for: person.known_for.filter(item => item.adult !== true).map(item => summary(item, item.media_type)) }));
    },
    async getPersonDetails(personId, options = {}) {
      const data = await request(`/person/${id(personId)}`, detailOptions(options), data => {
        if (!named(data) || !array(data.also_known_as, name => typeof name === 'string')) badResponse();
      });
      return { ...personSummary(data), biography: data.biography ?? '', birthday: data.birthday || null,
        deathday: data.deathday || null, place_of_birth: data.place_of_birth ?? null,
        also_known_as: data.also_known_as, gender: data.gender ?? 0, homepage: data.homepage ?? null, imdb_id: data.imdb_id ?? null };
    },
    async getPersonCredits(personId, options = {}) {
      const data = await request(`/person/${id(personId)}/combined_credits`, detailOptions(options), data => {
        if (!Number.isInteger(data.id) || !array(data.cast, mixedMedia) || !array(data.crew, mixedMedia)) badResponse();
      });
      const normalize = item => ({ ...summary(item, item.media_type), credit_id: item.credit_id ?? null,
        ...(item.media_type === 'tv' ? { episode_count: item.episode_count ?? null } : {}) });
      return { id: data.id,
        cast: data.cast.filter(item => item.adult !== true).map(item => ({ ...normalize(item), character: item.character ?? '', order: item.order ?? null })),
        crew: data.crew.filter(item => item.adult !== true).map(item => ({ ...normalize(item), department: item.department ?? '', job: item.job ?? '' })),
      };
    },
    async searchTv(query, options = {}) {
      const params = { ...paging(options, ['year', 'firstAirDateYear', 'sort']), query: queryText(query), include_adult: false };
      const sort = searchSort(options.sort, invalid);
      if (options.year !== undefined) params.year = number(options.year, 'year', 1000, 9999, true);
      if (options.firstAirDateYear !== undefined) params.first_air_date_year = number(options.firstAirDateYear, 'firstAirDateYear', 1000, 9999, true);
      const { page, ...filters } = params;
      return searchPages.page(JSON.stringify(['tv', filters]), async page => {
        const data = await request('/search/tv', { ...filters, page }, validatePage(item => media(item, 'tv')));
        return pageResult(data, item => summary(item, 'tv'));
      }, page, sort);
    },
    async getTvDetails(seriesId, options = {}) {
      const data = await request(`/tv/${id(seriesId)}`, { ...detailOptions(options), append_to_response: 'credits,videos' }, data => {
        if (!named(data) || !array(data.genres, named) || !array(data.seasons, named) || !array(data.created_by, named)
          || !array(data.networks, named) || !array(data.credits?.cast, named) || !array(data.videos?.results, video)) badResponse();
      });
      const videos = trailers(data.videos.results);
      return { ...summary(data, 'tv'), genres: data.genres.map(({ id, name }) => ({ id, name })),
        status: data.status ?? null, type: data.type ?? null, tagline: data.tagline ?? '', homepage: data.homepage ?? null,
        in_production: data.in_production === true, last_air_date: data.last_air_date || null,
        number_of_seasons: data.number_of_seasons ?? 0, number_of_episodes: data.number_of_episodes ?? 0,
        episode_run_time: data.episode_run_time ?? [], languages: data.languages ?? [],
        created_by: data.created_by.map(({ id, name, profile_path }) => ({ id, name, profile_path: profile_path ?? null })),
        networks: data.networks.map(({ id, name, logo_path, origin_country }) => ({ id, name, logo_path: logo_path ?? null, origin_country: origin_country ?? null })),
        seasons: data.seasons.map(s => ({ id: s.id, name: s.name, overview: s.overview ?? '', season_number: s.season_number,
          episode_count: s.episode_count ?? 0, air_date: s.air_date || null, poster_path: s.poster_path ?? null })),
        cast: data.credits.cast.map(({ id, name, character, profile_path, order }) => ({ id, name, character: character ?? '', profile_path: profile_path ?? null, order })),
        trailers: videos, trailer: videos[0] ?? null,
      };
    },
    async getTrendingMovies(timeWindow = 'day', options = {}) {
      if (!['day', 'week'].includes(timeWindow)) invalid('timeWindow must be day or week');
      return movieList(`/trending/movie/${timeWindow}`, options);
    },
    async getRegionalPopularMovies(options = {}) {
      const params = paging(options, ['region']);
      if (typeof options.region !== 'string' || !/^[A-Z]{2}$/.test(options.region)) invalid('region must be a two-letter uppercase country code');
      // TMDb trending is global. Discover filters regional releases but ranks by global popularity.
      const data = await request('/discover/movie', { ...params, region: options.region,
        sort_by: 'popularity.desc', include_adult: false, include_video: false,
        'release_date.lte': new Date().toISOString().slice(0, 10),
        with_release_type: '2|3|4|5|6',
      }, validatePage(item => media(item, 'movie')));
      return { ...pageResult(data, item => summary(item, 'movie')), region: options.region, ranking: 'regional_releases_by_popularity' };
    },
    getNowPlayingMovies: (options = {}) => movieList('/movie/now_playing', options, true),
    getUpcomingMovies: (options = {}) => movieList('/movie/upcoming', options, true),
    async getSimilarMovies(movieId, options = {}) { return movieList(`/movie/${id(movieId)}/similar`, options); },
    async getMovieRecommendations(movieId, options = {}) { return movieList(`/movie/${id(movieId)}/recommendations`, options); },
  };
}
module.exports = { createCatalogMethods, CATALOG_METHODS };
