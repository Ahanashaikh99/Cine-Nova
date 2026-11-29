'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createTmdbClient } = require('../tmdbClient');
const { createCatalogRouter } = require('../routes/catalog');
const { createDiscoverRouter } = require('../routes/discover');
const { createGenresRouter } = require('../routes/genres');
const { errorHandler } = require('../middleware/errorHandler');

const movie = { id: 10, title: 'Movie', genre_ids: [18], poster_path: '/movie.jpg', vote_count: 100 };
const tv = { id: 20, name: 'Series', first_air_date: '2020-01-01', genre_ids: [18] };
const person = { id: 30, name: 'Actor', known_for_department: 'Acting', known_for: [{ ...movie, media_type: 'movie' }, { ...tv, media_type: 'tv' }] };
const personDetail = { ...person, biography: 'Biography', birthday: '1980-01-01', also_known_as: ['Other name'] };
const credits = { id: 30, cast: [{ ...movie, media_type: 'movie', character: 'Hero', credit_id: 'cast-1' },
  { ...tv, media_type: 'tv', character: 'Guest', episode_count: 3 }], crew: [{ ...movie, media_type: 'movie', department: 'Directing', job: 'Director' }] };
const tvDetail = { ...tv, genres: [{ id: 18, name: 'Drama' }], seasons: [{ id: 21, name: 'Season 1', season_number: 1, episode_count: 8 }],
  created_by: [{ id: 30, name: 'Creator' }], networks: [{ id: 40, name: 'Network' }], number_of_seasons: 1, number_of_episodes: 8,
  credits: { cast: [{ id: 30, name: 'Actor', character: 'Lead' }] }, videos: { results: [
    { id: 'a', name: 'Fan trailer', type: 'Trailer', site: 'YouTube', key: 'fan' },
    { id: 'b', name: 'Official trailer', type: 'Trailer', site: 'YouTube', key: 'official', official: true },
    { id: 'c', type: 'Teaser', site: 'YouTube', key: 'teaser' },
  ] } };
const page = item => ({ page: 1, total_pages: 3, total_results: 41, results: [item] });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
function bodyFor(url) {
  const path = url.pathname;
  if (path.endsWith('/search/person')) return page(person);
  if (path.endsWith('/combined_credits')) return credits;
  if (path.endsWith('/person/30')) return personDetail;
  if (path.endsWith('/search/tv')) return page(tv);
  if (/\/tv\/\d+\/(recommendations|similar)$/.test(path)) return page(tv);
  if (path.endsWith('/tv/20')) return tvDetail;
  if (path.endsWith('/genre/tv/list')) return { genres: [{ id: 10765, name: 'Sci-Fi & Fantasy' }] };
  if (path.includes('/trending/tv/') || path.endsWith('/tv/on_the_air') || path.endsWith('/discover/tv')) return page(tv);
  if (path.endsWith('/movie/10')) return { ...movie, genres: [], credits: { cast: [] }, videos: { results: [] } };
  if (path.endsWith('/now_playing') || path.endsWith('/upcoming')) return { ...page(movie), dates: { minimum: '2026-11-01', maximum: '2026-12-01' } };
  return page(movie);
}
function fixture(handler = url => json(bodyFor(url))) {
  const calls = [];
  const client = createTmdbClient({ token: 'test-app-token', fetchImpl: async (url, init) => {
    calls.push({ url: new URL(url), init }); return handler(new URL(url), init);
  } });
  return { client, calls };
}

test('person search encodes names, returns known-for movie/TV items and shares only identical public queries', async () => {
  const { client, calls } = fixture();
  const data = await client.searchPeople('  송강호 & friends  ', { language: 'ko-KR', page: '2' });
  assert.equal(calls[0].url.pathname, '/3/search/person');
  assert.equal(calls[0].url.searchParams.get('query'), '송강호 & friends');
  assert.equal(calls[0].url.searchParams.get('include_adult'), 'false');
  assert.equal(data.results[0].known_for[1].media_type, 'tv');
  assert.equal(data.results[0].known_for[0].poster_url, 'https://image.tmdb.org/t/p/w500/movie.jpg');
  data.results[0].name = 'mutated';
  assert.equal((await client.searchPeople('송강호 & friends', { language: 'ko-KR', page: 2 })).results[0].name, 'Actor');
  assert.equal(calls.length, 1);
  await client.searchPeople('송강호 & friends', { language: 'en-US', page: 2 });
  assert.equal(calls.length, 2);
});

test('person details and combined credits preserve biography, roles, media types and crew jobs', async () => {
  const { client, calls } = fixture();
  const detail = await client.getPersonDetails('30', { language: 'ko-KR' });
  const data = await client.getPersonCredits(30, { language: 'ko-KR' });
  assert.equal(detail.biography, 'Biography');
  assert.equal(detail.deathday, null);
  assert.deepEqual(detail.also_known_as, ['Other name']);
  assert.equal(data.cast[0].character, 'Hero');
  assert.equal(data.cast[1].episode_count, 3);
  assert.equal(data.crew[0].job, 'Director');
  assert.equal(calls[1].url.pathname, '/3/person/30/combined_credits');
});

test('TV search distinguishes year from first-air-date year and preserves TV field names', async () => {
  const { client, calls } = fixture();
  const data = await client.searchTv('Dark', { year: '2022', firstAirDateYear: '2020', language: 'ko-KR' });
  assert.equal(calls[0].url.pathname, '/3/search/tv');
  assert.equal(calls[0].url.searchParams.get('year'), '2022');
  assert.equal(calls[0].url.searchParams.get('first_air_date_year'), '2020');
  assert.equal(calls[0].url.searchParams.get('include_adult'), 'false');
  assert.equal(data.results[0].name, 'Series');
  assert.equal(data.results[0].first_air_date, '2020-01-01');
  assert.equal(data.results[0].title, undefined);
});

test('TV details include seasons, cast and official trailers in one request', async () => {
  const { client, calls } = fixture();
  const data = await client.getTvDetails(20);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.searchParams.get('append_to_response'), 'credits,videos');
  assert.equal(data.number_of_episodes, 8);
  assert.equal(data.seasons[0].season_number, 1);
  assert.equal(data.cast[0].character, 'Lead');
  assert.equal(data.created_by[0].name, 'Creator');
  assert.equal(data.trailers.length, 2);
  assert.equal(data.trailer.key, 'official');
});

test('day/week trending, regional now-playing/upcoming and per-movie recommendations use distinct cache entries', async () => {
  const { client, calls } = fixture();
  await client.getTrendingMovies('day');
  await client.getTrendingMovies('week');
  const now = await client.getNowPlayingMovies({ region: 'KR' });
  await client.getNowPlayingMovies({ region: 'US' });
  const upcoming = await client.getUpcomingMovies({ region: 'KR', page: 2 });
  await client.getSimilarMovies(10, { language: 'ko-KR' });
  await client.getMovieRecommendations(10, { language: 'ko-KR' });
  assert.deepEqual(calls.map(call => call.url.pathname), [
    '/3/trending/movie/day', '/3/trending/movie/week', '/3/movie/now_playing', '/3/movie/now_playing',
    '/3/movie/upcoming', '/3/movie/10/similar', '/3/movie/10/recommendations',
  ]);
  assert.equal(calls[2].url.searchParams.get('region'), 'KR');
  assert.equal(calls[4].url.searchParams.get('page'), '2');
  assert.equal(now.dates.minimum, '2026-11-01');
  assert.equal(upcoming.dates.maximum, '2026-12-01');
  await client.getTrendingMovies('week');
  assert.equal(calls.length, 7);
});

test('TV related-title results retain TV metadata and cache independently from movies, pages and languages', async () => {
  const { client, calls } = fixture(url => json(url.pathname.includes('/movie/') ? page(movie)
    : { ...page(tv), results: [tv, { ...tv, id: 21, adult: true }] }));
  const recommendations = await client.getTvRecommendations(20, { page: 2, language: 'ko-KR' });
  assert.equal(recommendations.results.length, 1);
  assert.equal(recommendations.results[0].media_type, 'tv');
  assert.equal(recommendations.results[0].name, 'Series');
  assert.equal(recommendations.results[0].first_air_date, '2020-01-01');
  recommendations.results[0].name = 'Mutated';
  assert.equal((await client.getTvRecommendations(20, { page: 2, language: 'ko-KR' })).results[0].name, 'Series');
  assert.equal(calls.length, 1);
  await client.getSimilarTv(20, { page: 2, language: 'ko-KR' });
  await client.getTvRecommendations(20, { page: 1, language: 'ko-KR' });
  await client.getTvRecommendations(20, { page: 2, language: 'en-US' });
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.slice(0, 2).map(call => call.url.pathname), ['/3/tv/20/recommendations', '/3/tv/20/similar']);
  assert.equal(calls[0].url.searchParams.get('page'), '2');
  assert.equal(calls[0].url.searchParams.get('language'), 'ko-KR');
  assert.equal((await client.getMovieRecommendations(20, { page: 2, language: 'ko-KR' })).results[0].media_type, 'movie');
  assert.equal(calls.length, 5);
});

test('catalog validates every input before network access', async () => {
  const { client, calls } = fixture();
  for (const action of [
    () => client.searchPeople(' '), () => client.searchPeople(['name']), () => client.searchPeople('name', { page: [1, 2] }),
    () => client.getPersonDetails('../30'), () => client.getPersonCredits(0),
    () => client.searchTv('Dark', { year: 999 }), () => client.searchTv('Dark', { firstAirDateYear: 10000 }),
    () => client.getTvDetails(20, { language: '../../' }), () => client.getTrendingMovies('month'),
    () => client.getNowPlayingMovies({ region: ['KR'] }), () => client.getUpcomingMovies({ region: 'korea' }),
    () => client.getSimilarMovies(true), () => client.getMovieRecommendations(10, { page: 501 }),
    () => client.getSimilarTv('../20'), () => client.getTvRecommendations(20, { page: 501 }),
    () => client.getTvRecommendations(20, { language: 'invalid' }), () => client.getSimilarTv(20, { session_id: 'private' }),
    () => client.getTrendingMovies('day', { session_id: 'stolen' }),
    () => client.getRegionalPopularMovies(), () => client.getRegionalPopularMovies({ region: ['KR'] }),
    () => client.getRegionalPopularMovies({ region: 'kr' }), () => client.getRegionalPopularMovies({ region: 'KR', time_window: 'day' }),
    () => client.getTrendingTv('month'), () => client.getTrendingTv('day', { page: [1, 2] }),
    () => client.getNowPlayingTv({ region: 'US' }), () => client.getUpcomingTv({ page: 501 }),
    () => client.discoverTv({ sortBy: 'primary_release_date.desc' }), () => client.discoverTv({ sortBy: ['popularity.desc'] }),
    () => client.discoverTv({ year: 999 }), () => client.discoverTv({ genreIds: '18' }),
    () => client.discoverTv({ genreIds: [0] }), () => client.discoverTv({ genreMode: 'invalid' }),
    () => client.discoverTv({ minRating: 11 }), () => client.discoverTv({ minVoteCount: -1 }),
    () => client.getTvGenres({ language: 'invalid' }),
  ]) await assert.rejects(async () => action(), error => error.status === 400);
  assert.equal(calls.length, 0);
});

test('regional popularity filters released titles and keeps region, language and page caches separate', async () => {
  const { client, calls } = fixture(url => json({ ...page({ ...movie, id: url.searchParams.get('region') === 'KR' ? 11 : 12 }), page: Number(url.searchParams.get('page')) }));
  const korean = await client.getRegionalPopularMovies({ region: 'KR', language: 'ja-JP' });
  const american = await client.getRegionalPopularMovies({ region: 'US', language: 'ja-JP' });
  assert.notEqual(korean.results[0].id, american.results[0].id);
  assert.equal(korean.ranking, 'regional_releases_by_popularity');
  const url = calls[0].url;
  assert.equal(url.pathname, '/3/discover/movie');
  assert.equal(url.searchParams.get('region'), 'KR');
  assert.equal(url.searchParams.get('language'), 'ja-JP');
  assert.equal(url.searchParams.get('sort_by'), 'popularity.desc');
  assert.equal(url.searchParams.get('with_release_type'), '2|3|4|5|6');
  assert.equal(url.searchParams.get('release_date.lte'), new Date().toISOString().slice(0, 10));
  assert.equal(url.searchParams.get('include_adult'), 'false');
  assert.equal(url.searchParams.has('time_window'), false);
  await client.getRegionalPopularMovies({ region: 'KR', language: 'ja-JP' });
  assert.equal(calls.length, 2);
  await client.getRegionalPopularMovies({ region: 'KR', language: 'ko-KR' });
  await client.getRegionalPopularMovies({ region: 'KR', language: 'ja-JP', page: 2 });
  assert.equal(calls.length, 4);
  assert.equal(calls[3].url.searchParams.get('page'), '2');
});

test('malformed nested catalog responses are rejected before caching', async () => {
  for (const [body, call] of [
    [page({ ...person, known_for: [null] }), client => client.searchPeople('actor')],
    [{ ...personDetail, also_known_as: [null] }, client => client.getPersonDetails(30)],
    [{ ...credits, cast: [{ id: 10, title: 'X', media_type: 'unknown' }] }, client => client.getPersonCredits(30)],
    [{ ...tvDetail, seasons: [null] }, client => client.getTvDetails(20)],
    [{ ...tvDetail, videos: { results: [null] } }, client => client.getTvDetails(20)],
    [page({ id: 20, title: 'wrong TV name' }), client => client.searchTv('Dark')],
    [{ ...page(movie), dates: { minimum: null } }, client => client.getUpcomingMovies()],
    [page(movie), client => client.getTrendingTv()],
    [page(movie), client => client.getNowPlayingTv()],
    [page(movie), client => client.getUpcomingTv()],
    [page(movie), client => client.discoverTv()],
    [{ genres: [null] }, client => client.getTvGenres()],
  ]) {
    const { client, calls } = fixture(() => json(body));
    await assert.rejects(() => call(client), error => error.code === 'INVALID_RESPONSE');
    await assert.rejects(() => call(client), error => error.code === 'INVALID_RESPONSE');
    assert.equal(calls.length, 2);
    assert.equal(client.getCacheStats().keys, 0);
  }
});

test('empty catalog lists and missing optional images/trailers have usable output', async () => {
  const { client } = fixture(url => url.pathname.endsWith('/tv/20')
    ? json({ ...tvDetail, seasons: [], created_by: [], networks: [], credits: { cast: [] }, videos: { results: [] } })
    : json({ page: 1, total_pages: 0, total_results: 0, results: [] }));
  assert.deepEqual((await client.searchPeople('unknown')).results, []);
  assert.deepEqual((await client.searchTv('unknown')).results, []);
  const detail = await client.getTvDetails(20);
  assert.equal(detail.poster_url, null);
  assert.equal(detail.trailer, null);
  assert.deepEqual(detail.trailers, []);
});

test('all catalog HTTP routes reach real client methods and reject invalid route/query parameters', async t => {
  const { client } = fixture();
  const app = express();
  app.use('/api/discover', createDiscoverRouter(client));
  app.use('/api/genres', createGenresRouter(client));
  app.use('/api', createCatalogRouter(client)); app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  for (const path of ['/people/search?query=Actor', '/people/30', '/people/30/credits', '/tv/search?query=Dark&first_air_date_year=2020', '/tv/20',
    '/movies/trending?time_window=day', '/movies/trending?time_window=week', '/movies/popular?region=JP&language=ja-JP', '/movies/now-playing?region=KR', '/movies/upcoming?region=KR',
    '/movies/10/similar', '/movies/10/recommendations', '/movies/10', '/tv/20/similar', '/tv/20/recommendations',
    '/tv/trending?time_window=week', '/tv/now-playing?page=2', '/tv/upcoming',
    '/discover?type=tv&genre=10765&year=2026&sort=release_date', '/genres?type=tv&language=ko-KR']) {
    const result = await fetch(base + path);
    assert.equal(result.status, 200, path);
    await result.json();
  }
  for (const path of ['/people/search?query=', '/people/0', '/people/30/credits?page=2', '/tv/search?query=x&page=1&page=2',
    '/tv/20?language=bad', '/movies/trending?time_window=month', '/movies/popular', '/movies/popular?region=KR&time_window=day', '/movies/popular?region=KR&region=US', '/movies/upcoming?region=kr', '/movies/10/similar?session_id=secret',
    '/tv/trending?time_window=month', '/tv/now-playing?page=1&page=2', '/tv/upcoming?region=US',
    '/discover?type=tv&genre=abc', '/discover?type=tv&year=invalid', '/genres?type=tv&language=bad']) {
    assert.equal((await fetch(base + path)).status, 400, path);
  }
});

test('TV collections use TV feeds, future premieres and distinct pagination/language caches', async () => {
  const { client, calls } = fixture();
  for (const window of ['day', 'week']) {
    const data = await client.getTrendingTv(window);
    assert.equal(data.results[0].media_type, 'tv');
    assert.equal(data.results[0].name, 'Series');
  }
  await client.getNowPlayingTv({ language: 'ko-KR', page: 2 });
  await client.getUpcomingTv({ language: 'ja-JP' });
  await client.getTvGenres({ language: 'ko-KR' });
  assert.deepEqual(calls.map(({ url }) => url.pathname), [
    '/3/trending/tv/day', '/3/trending/tv/week', '/3/tv/on_the_air', '/3/discover/tv', '/3/genre/tv/list',
  ]);
  assert.equal(calls[2].url.searchParams.get('page'), '2');
  assert.equal(calls[2].url.searchParams.get('language'), 'ko-KR');
  const tomorrow = new Date(); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  assert.equal(calls[3].url.searchParams.get('first_air_date.gte'), tomorrow.toISOString().slice(0, 10));
  assert.equal(calls[3].url.searchParams.get('include_null_first_air_dates'), 'false');
  assert.equal(calls[3].url.searchParams.get('sort_by'), 'first_air_date.asc');
  assert.equal(calls[3].url.searchParams.get('include_adult'), 'false');
  await client.getTrendingTv('week');
  assert.equal(calls.length, 5);
  await client.getTrendingTv('week', { page: 2 });
  await client.getTrendingTv('week', { language: 'ko-KR' });
  assert.equal(calls.length, 7);
});

test('TV categories combine TV genre IDs, premiere year, minimum rating and sorting upstream', async t => {
  const { client, calls } = fixture();
  const app = express(); app.use('/api/discover', createDiscoverRouter(client)); app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/discover?type=tv`;
  for (const [sort, expectedSort, expectedVotes] of [
    ['vote_average', 'vote_average.desc', '30'], ['release_date', 'first_air_date.desc', '50'],
  ]) {
    const result = await fetch(`${base}&genre=10765%7C18&year=2026&min_rating=7&sort=${sort}&page=2&language=ko-KR`);
    assert.equal(result.status, 200);
    assert.equal((await result.json()).results[0].media_type, 'tv');
    const url = calls.at(-1).url;
    assert.equal(url.pathname, '/3/discover/tv');
    assert.equal(url.searchParams.get('with_genres'), '18|10765');
    assert.equal(url.searchParams.get('first_air_date_year'), '2026');
    assert.equal(url.searchParams.get('vote_average.gte'), '7');
    assert.equal(url.searchParams.get('vote_count.gte'), expectedVotes);
    assert.equal(url.searchParams.get('sort_by'), expectedSort);
    assert.equal(url.searchParams.get('language'), 'ko-KR');
    assert.equal(url.searchParams.get('page'), '2');
  }
});
