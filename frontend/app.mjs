import { LANGUAGES, normalizeLanguage, featuredCollection } from './preferences.mjs';
import { enhanceSelects, refreshDropdowns } from './dropdown.mjs';
import { createCommunity } from './community.mjs';
import { createApi, friendlyError } from './api.mjs';
import { PAGE_SIZES, pageSize, loadPage } from './pagination.mjs';
import { createSocialAuth, socialAuthError } from './social-auth.mjs';
import { escape as e, imageUrl, rating, year, route, icon, grid, collectionAction, tmdbReviewCards, empty, loading, pager, queryString as qs } from './ui.mjs';

const api = createApi();
const main = document.querySelector('#main');
const dialog = document.querySelector('#auth-dialog');
let controller;
let pageCleanup;
let renderVersion = 0;
let authMode = 'login';
let authBusy = false;
let socialClient;
let socialPreparation;
let toastTimer;
let reviewContext;
const community = createCommunity({
  api, notify, friendlyError,
  getContext: () => (reviewContext ? { type: reviewContext.type, id: reviewContext.id } : null),
  reload: (type, id) => community.load(type, id),
});
let homeRecommendationVersion = 0;
let preferences = { language: 'en-US', pageSize: 20 };
try {
  const saved = JSON.parse(localStorage.getItem('cinenova.preferences') || '{}');
  preferences.language = normalizeLanguage(saved?.language);
  preferences.pageSize = pageSize(saved?.pageSize);
  localStorage.setItem('cinenova.preferences', JSON.stringify(preferences));
} catch { /* Defaults also work when storage is unavailable. */ }
const button = (text, action, style = 'primary', extra = '') => `<button class="button ${style}" data-action="${action}" ${extra}>${text}</button>`;
const link = (text, href, style = 'primary') => `<a class="button ${style}" href="${e(href)}">${text}</a>`;
const heading = (eyebrow, title, description) => `<header class="page-heading"><p class="eyebrow">${e(eyebrow)}</p><h1>${e(title)}</h1><p>${e(description)}</p></header>`;
const page = html => `<div class="container page">${html}</div>`;
const selected = (a, b) => String(a) === String(b) ? ' selected' : '';
const endpoint = (path, params = {}) => `${path}?${qs({ language: preferences.language, ...params })}`;
const selectedPageSize = params => pageSize(params.page_size ?? preferences.pageSize);
const listToolbar = (text, size, controls = '') => `<div class="list-toolbar"><p class="result-count">${e(text)}</p><div class="list-controls${controls ? ' has-sort' : ''}">${controls}<label class="page-size-control">Items per page<select id="page-size-select">${PAGE_SIZES.map(value => `<option value="${value}"${selected(value, size)}>${value}</option>`).join('')}</select></label></div></div>`;
function locationState() {
  const url = new URL((location.hash.slice(1) || '/'), location.origin);
  return { path: url.pathname, params: Object.fromEntries(url.searchParams) };
}
function notify(message, accountLink = false) {
  const toast = document.querySelector('#toast');
  toast.innerHTML = `${e(message)}${accountLink ? '<a href="#/account">Open account</a>' : ''}`;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, accountLink ? 10000 : 5500);
}
function setAccountButton() { document.querySelector('#account-label').textContent = api.getSession() ? 'My account' : 'Sign in'; }
function setAuthBusy(busy) {
  authBusy = busy;
  dialog.setAttribute('aria-busy', String(busy));
  dialog.querySelectorAll('button, input').forEach(control => { control.disabled = busy; });
}
function getSocialClient() {
  if (socialClient) return Promise.resolve(socialClient);
  return socialPreparation ??= api.request('/auth/config').then(createSocialAuth).then(client => {
    socialClient = client;
    return client;
  }).finally(() => { socialPreparation = null; });
}
function prepareSocialAuth() {
  if (socialClient) return;
  const status = document.querySelector('#social-status');
  status.textContent = 'Preparing Google sign-in…';
  getSocialClient().then(() => {
    status.textContent = '';
  }).catch(error => { status.textContent = socialAuthError(error); }).finally(() => {
    setAuthBusy(authBusy);
  });
}
function showAuth(mode = 'login') {
  if (authBusy) return;
  authMode = mode;
  const signup = mode === 'signup';
  document.querySelector('#auth-title').textContent = signup ? 'Make it your cinema.' : 'Welcome back.';
  document.querySelector('#auth-description').textContent = signup ? 'Create your Cine-Nova account. A place for every story you love.' : 'Your favorites, all in one place.';
  document.querySelector('#auth-submit').textContent = signup ? 'Create account' : 'Sign in';
  const password = document.querySelector('#auth-password');
  password.minLength = signup ? 8 : 1;
  password.autocomplete = signup ? 'new-password' : 'current-password';
  password.placeholder = signup ? 'At least 8 characters' : 'Your password';
  document.querySelector('#auth-switch').innerHTML = signup ? 'Already have an account? <button type="button" data-action="login">Sign in</button>' : 'New to Cine-Nova? <button type="button" data-action="signup">Create an account</button>';
  document.querySelector('#auth-error').hidden = true;
  if (!dialog.open) dialog.showModal();
  setAuthBusy(false);
}
function publicError(error) { return `<div class="notice error" role="alert">${e(friendlyError(error))} ${button('Try again', 'retry', 'secondary')}</div>`; }

function homeTrendingTools(type, periods) {
  const current = periods[type];
  const links = [['day', 'Today'], ['week', 'This week']].map(([value, label]) => {
    const next = { ...periods, [type]: value };
    const href = route('/', { window: next.movie, tv_window: next.tv });
    return `<a id="period-${type}-${value}" data-trending-period href="${e(href)}"${current === value ? ' class="active" aria-current="true"' : ''}>${label}</a>`;
  });
  const browse = route('/browse', { type: type === 'tv' ? 'tv' : undefined, window: current });
  return `<div class="section-tools"><div class="segmented" role="group" aria-label="${type === 'tv' ? 'TV' : 'Movie'} trending period">${links.join('')}</div><a class="text-link" href="${e(browse)}">Explore all ↗</a></div>`;
}

async function home(params, get, version) {
  const featuredFeed = featuredCollection(params.window);
  const tvFeed = featuredCollection(params.tv_window ?? params.window, 'tv');
  const periods = { movie: featuredFeed.params.time_window, tv: tvFeed.params.time_window };
  const [trending, tvTrending] = await Promise.allSettled([
    get(endpoint(featuredFeed.path, featuredFeed.params)),
    get(endpoint(tvFeed.path, tvFeed.params)),
  ]);
  if (trending.status === 'rejected') throw trending.reason;
  const movies = trending.value.results;
  const featured = movies.find(movie => movie.backdrop_path) || movies[0];
  const hero = featured ? `<section class="hero" aria-label="Featured film">${imageUrl(featured.backdrop_path) ? `<img class="hero-image" src="${e(imageUrl(featured.backdrop_path, 'w1280'))}" alt="" fetchpriority="high">` : ''}<div class="hero-copy"><p class="eyebrow">${icon('film')} IN THE SPOTLIGHT</p><div class="hero-meta"><span>${e(year(featured))}</span><span>Movie</span><span>${icon('star')}${rating(featured.vote_average)} on TMDB</span></div><h2>${e(featured.title)}</h2><p class="hero-summary">${e(featured.overview || 'Discover the story behind this trending film.')}</p><div class="hero-actions">${link('Explore the film', route(`/movie/${featured.id}`), 'white')}${button(`${icon('plus')} Watchlist`, 'save', 'glass', `data-type="movie" data-id="${featured.id}" data-field="watchlist" data-value="true"`)}</div></div><span class="hero-caption">A story worth discovering</span></section>` : empty('The next story is on its way.', 'There are no trending films to show right now.');
  const signedIn = Boolean(api.getSession());
  const tvResults = tvTrending.status === 'fulfilled'
    ? tvTrending.value.results.length ? grid(tvTrending.value.results.slice(0, 6), 'tv')
      : empty('No trending TV shows yet.', 'Check back soon for more stories.')
    : publicError(tvTrending.reason);
  const html = `<div class="container page" style="padding-top:0">
    <header class="intro"><div><p class="eyebrow">A WORLD OF STORIES. ONE PLACE TO FIND YOURS.</p><h1>A little escape.<br><span>A lasting feeling.</span></h1></div><p class="intro-note">Discover something new.<br>Rediscover something you love.</p></header>
    ${hero}
    <section class="section" aria-labelledby="home-movies-heading">
      <div class="section-heading"><div><h2 id="home-movies-heading">Trending movies</h2><p>${e(featuredFeed.description)}</p></div>
        ${homeTrendingTools('movie', periods)}
      </div>${grid(movies.slice(0, 6))}
    </section>
    <section class="section" aria-labelledby="home-tv-heading">
      <div class="section-heading"><div><h2 id="home-tv-heading">Trending TV shows</h2><p>${e(tvFeed.description)}</p></div>${homeTrendingTools('tv', periods)}</div>
      ${tvResults}
    </section>
    <section class="section" aria-labelledby="home-for-you-heading">
      <div class="section-heading"><div><h2 id="home-for-you-heading">For you</h2><p>Contents inspired by your favorites and watchlist.</p></div>${signedIn ? '<a class="text-link" href="#/library?tab=recommendations">Explore all ↗</a>' : ''}</div>
      <div id="home-recommendations" aria-busy="${signedIn}">${signedIn ? '<p class="muted" role="status">Finding your next favorite…</p>' : empty('A space for your kind of story.', 'Sign in and save movies or TV shows to get recommendations inspired by you.', button('Sign in', 'login'))}</div>
    </section>
  </div>`;
  return { html, after: signedIn ? () => loadHomeRecommendations(get, version) : undefined };
}

async function loadHomeRecommendations(get, version) {
  const host = document.querySelector('#home-recommendations');
  if (!host || version !== renderVersion || !api.getSession()) return;
  const requestVersion = ++homeRecommendationVersion;
  const isCurrent = () => version === renderVersion && requestVersion === homeRecommendationVersion;
  host.setAttribute('aria-busy', 'true');
  try {
    const data = await get(endpoint('/account/recommendations', { source: 'all', page: 1, page_size: 6 }), { auth: true });
    if (!isCurrent()) return;
    const notices = [];
    if (data.partial) notices.push('Some recommendations may be missing.');
    if (data.exclusions_complete === false) notices.push('Some saved titles may still appear.');
    const notice = notices.length ? `<div class="notice">${notices.join(' ')}</div>` : '';
    const noMatches = data.reason === 'NO_MATCHES';
    host.innerHTML = notice + (data.results.length ? grid(data.results, 'movie', { reason: true })
      : empty(noMatches ? 'More stories are on their way.' : 'Your next favorite starts with you.',
        noMatches ? 'Try saving another movie or TV show to discover more recommendations.' : 'Save movies or TV shows to your favorites or watchlist to inspire recommendations.',
        link('Explore movies', '#/browse') + ' ' + link('Explore TV shows', '#/browse?type=tv', 'secondary')));
  } catch (error) {
    if (isCurrent()) host.innerHTML = publicError(error) + (error.status === 401 ? button('Sign in', 'login', 'secondary') : '');
  } finally { if (isCurrent()) host.setAttribute('aria-busy', 'false'); }
}

async function browse(params, get) {
  const requested = ['movie', 'tv'].includes(params.type) ? params.type : null;
  const collection = ['trending', 'now-playing', 'upcoming', 'discover'].includes(params.collection) ? params.collection : 'trending';
  // Movies and TV shows are browsed together by default. Other collections are per type.
  const scope = requested ?? (collection === 'trending' ? 'all' : 'movie');
  const isAll = scope === 'all';
  const isTv = scope === 'tv';
  const type = isTv ? 'tv' : 'movie';
  const browseParams = isAll ? {} : { type: scope };
  const noun = isAll ? 'titles' : isTv ? 'TV shows' : 'films';
  const featuredFeed = featuredCollection(params.window, isAll ? 'all' : type);
  const titles = { trending: [featuredFeed.title, featuredFeed.description], 'now-playing': isTv ? ['On the air.', 'TV shows airing this week.'] : ['The big-screen feeling.', 'Films currently playing around the world.'], upcoming: ['Something to look forward to.', isTv ? 'Discover TV shows with an upcoming series premiere.' : 'Discover films coming soon to the big screen.'], discover: ['Categories.', isTv ? 'Explore TV shows by genre, first air year, and rating.' : 'Explore movies by genre, release year, and rating.'] };
  const size = selectedPageSize(params);
  const options = {};
  if (collection === 'trending') Object.assign(options, featuredFeed.params);
  if (collection === 'discover') Object.assign(options, { type, genre: params.genre, year: params.year, min_rating: params.min_rating, sort: params.sort || 'popularity' });
  const [data, genres] = await Promise.all([
    loadPage(number => get(endpoint(collection === 'discover' ? '/discover' : collection === 'trending' ? featuredFeed.path : `/${isTv ? 'tv' : 'movies'}/${collection}`, { ...options, page: number })), params.page, size),
    collection === 'discover' ? get(endpoint('/genres', { type })).catch(() => ({ genres: [] })) : null,
  ]);
  const scopeTabs = `<nav class="tabs" aria-label="Browse movies and TV shows">${[['all', 'All'], ['movie', 'Movies'], ['tv', 'TV shows']].map(([key, text]) => `<a class="${scope === key ? 'active' : ''}" href="${e(route('/browse', key === 'all' ? {} : { type: key }))}">${text}</a>`).join('')}</nav>`;
  const tabs = isAll ? '' : `<nav class="tabs" aria-label="${isTv ? 'TV show' : 'Movie'} collections">${Object.entries({ trending: 'Trending', 'now-playing': 'Now playing', upcoming: 'Coming soon', discover: 'Categories' }).map(([key, text]) => `<a class="${collection === key ? 'active' : ''}" href="${e(route('/browse', { ...browseParams, collection: key }))}">${text}</a>`).join('')}</nav>`;
  const filters = collection === 'discover' ? `<form class="filters" id="filter-form"><input type="hidden" name="type" value="${type}"><label>Genre<select name="genre"><option value="">All genres</option>${genres.genres.map(g => `<option value="${g.id}"${selected(g.id, params.genre)}>${e(g.name)}</option>`).join('')}</select></label><label>${isTv ? 'First air year' : 'Release year'}<input type="number" name="year" min="1000" max="9999" placeholder="Any year" value="${e(params.year || '')}"></label><label>Minimum rating<select name="min_rating">${[['', 'Any rating'], [6, '6+ / 10'], [7, '7+ / 10'], [8, '8+ / 10']].map(([v, text]) => `<option value="${v}"${selected(v, params.min_rating || '')}>${text}</option>`).join('')}</select></label><label>Sort by<select name="sort">${[['popularity', 'Most popular'], ['vote_average', 'Top rated · 30+ ratings'], ['release_date', 'Newest first']].map(([v, text]) => `<option value="${v}"${selected(v, params.sort || 'popularity')}>${text}</option>`).join('')}</select></label><button class="button primary" type="submit">Apply filters</button></form>` : collection === 'trending' ? `<div class="filters"><div class="segmented"><a class="${options.time_window === 'day' ? 'active' : ''}" href="${e(route('/browse', { ...browseParams, window: 'day' }))}">Today</a><a class="${options.time_window === 'week' ? 'active' : ''}" href="${e(route('/browse', { ...browseParams, window: 'week' }))}">This week</a></div></div>` : '';
  const headingKicker = isAll ? 'MOVIES AND SHOWS, TOGETHER' : isTv ? 'YOUR NEXT GREAT SHOW' : 'YOUR NEXT GREAT FILM';
  return page(`${heading(headingKicker, ...titles[collection])}${scopeTabs}${tabs}${filters}${listToolbar(`${Number(data.total_results).toLocaleString()} ${noun} to explore`, size)}${data.results.length ? grid(data.results, type, { paged: true }) : empty(`No ${noun} found.`, 'Try a different combination of filters.')}${pager(data, '/browse', { ...params, collection })}`);
}

async function search(params, get) {
  const type = ['keyword', 'movie', 'tv', 'person'].includes(params.type) ? params.type : 'keyword';
  const sort = ['vote_average', 'popularity'].includes(params.sort) ? params.sort : 'relevance';
  const contentSort = type === 'person' ? undefined : sort;
  const sortControl = type === 'person' ? '' : `<label class="page-size-control">Sort by<select id="search-sort-select">${[['relevance', 'Most relevant'], ['vote_average', 'Top rated'], ['popularity', 'Most popular']].map(([value, label]) => `<option value="${value}"${selected(value, sort)}>${label}</option>`).join('')}</select></label>`;
  const query = (params.query || '').trim();
  const labels = { keyword: ['Every story starts somewhere.', 'Search a place, theme, or keyword'], movie: ['Find your next feeling', 'Search for a film'], tv: ['One more episode.', 'Search for a TV show'], person: ['The people behind the magic.', 'Search for an actor or filmmaker'] };
  const size = selectedPageSize(params);
  const data = query ? await loadPage(number => get(endpoint({ keyword: '/search/keywords', movie: '/search', tv: '/tv/search', person: '/people/search' }[type], { query, page: number, sort: contentSort }), { timeout: contentSort && contentSort !== 'relevance' ? 120000 : 20000 }), params.page, size) : null;
  const suggestions = { keyword: ['뉴욕', 'New York', 'Time travel'], movie: ['Interstellar', 'Past Lives', 'Spirited Away'], tv: ['Severance', 'Dark', 'The Bear'], person: ['Saoirse Ronan', 'Bong Joon-ho', 'Tom Hanks'] };
  return page(`${heading('A LITTLE CURIOSITY GOES A LONG WAY', labels[type][0], type === 'keyword' ? 'Find movies and TV shows by setting, theme, title, or story description.' : 'The story you’re looking for might be one search away.')}<form class="search-form" id="search-form">${icon('search')}<input name="query" aria-label="${labels[type][1]}" placeholder="${labels[type][1]}…" maxlength="500" value="${e(query)}" required><input type="hidden" name="type" value="${type}"><input type="hidden" name="sort" value="${contentSort || ''}"><button class="button primary" type="submit">Search</button></form><nav class="tabs" aria-label="Search category">${Object.entries({ keyword: 'Keywords', movie: 'Movies', tv: 'TV shows', person: 'People' }).map(([key, text]) => `<a class="${key === type ? 'active' : ''}" href="${e(route('/search', { type: key, query, sort: key === 'person' || sort === 'relevance' ? undefined : sort, page_size: params.page_size }))}">${text}</a>`).join('')}</nav>${data ? `${data.demo_mode ? '<div class="notice">Demo results — configure a TMDb credential on the server to browse live movie data.</div>' : ''}${type === 'keyword' ? `<p class="notice">Description matches cover the titles collected by Cine-Nova, not the entire TMDB catalog.</p>${data.partial ? `<p class="notice">${data.truncated ? 'Showing a selection of matches. Try a more specific keyword to narrow the results.' : 'Some search sources are unavailable. Try again for more results.'}</p>` : ''}` : ''}${type !== 'keyword' && data.truncated ? '<p class="notice">Sorting covers the first 10,000 available search matches. Try a more specific query to narrow the results.</p>' : ''}${listToolbar(`${Number(data.total_results).toLocaleString()} results for “${query}”`, size, sortControl)}${data.results.length ? grid(data.results, type === 'keyword' ? 'movie' : type, { paged: true, keywordSearch: type === 'keyword' }) : empty('No match. Plenty more stories.', type === 'keyword' ? 'Try another place or theme, or its English name.' : 'Try a different title, name, or spelling.')}${pager(data, '/search', { query, type, sort: contentSort })}` : empty('What are you in the mood for?', type === 'keyword' ? 'Try a city, a setting, or a theme — like New York or time travel.' : 'Start with a title or a name. Or follow a little inspiration.', `<div class="suggestions">${suggestions[type].map(text => `<a href="${e(route('/search', { type, query: text, sort: contentSort }))}">${e(text)}</a>`).join('')}</div>`)}`);
}

function castCards(cast) {
  return `<div class="cast-list">${cast.slice(0, 16).map(person => `<a class="cast-card" href="#/person/${person.id}">${imageUrl(person.profile_path) ? `<img src="${imageUrl(person.profile_path, 'w185')}" alt="" loading="lazy">` : `<div class="cast-placeholder">${icon('star')}</div>`}<strong>${e(person.name)}</strong><span>${e(person.character)}</span></a>`).join('')}</div>`;
}
async function detail(type, id, get, version) {
  const data = await get(endpoint(type === 'movie' ? `/movies/${id}` : `/tv/${id}`));
  const title = data.title || data.name;
  document.title = `${title} — Cine-Nova`;
  const backdrop = imageUrl(data.backdrop_path, 'w1280');
  const trailer = data.trailer?.key ? `https://www.youtube.com/watch?v=${encodeURIComponent(data.trailer.key)}` : null;
  const duration = type === 'movie' ? (data.runtime ? `${Math.floor(data.runtime / 60)}h ${data.runtime % 60}m` : '') : `${data.number_of_seasons} seasons · ${data.number_of_episodes} episodes`;
  const genreNames = (data.genres || []).map(g => g.name).join(' · ');
  const html = page(`<a class="detail-back" href="${type === 'tv' ? '#/browse?type=tv' : '#/browse'}">← Explore ${type === 'movie' ? 'movies' : 'TV shows'}</a><section class="detail-hero">${backdrop ? `<img class="hero-image" src="${e(backdrop)}" alt="">` : ''}${imageUrl(data.poster_path) ? `<img class="detail-poster" src="${imageUrl(data.poster_path)}" alt="${e(title)} poster">` : ''}<div class="detail-copy"><p class="eyebrow">${type === 'movie' ? 'THE MOVIE COLLECTION' : 'THE TV COLLECTION'}</p><h1>${e(title)}</h1><p class="detail-meta">${e([year(data), duration, genreNames].filter(Boolean).join(' · '))}<br>★ ${rating(data.vote_average)} / 10 on TMDB · ${Number(data.vote_count || 0).toLocaleString()} ratings</p>${data.tagline ? `<p class="tagline">${e(data.tagline)}</p>` : ''}<p class="overview">${e(data.overview || 'An overview is not available in your selected language.')}</p><div class="hero-actions">${trailer ? `<a class="button white" href="${e(trailer)}" target="_blank" rel="noopener noreferrer">${icon('play')} Watch trailer ↗</a>` : ''}${button(`${icon('plus')} Add to watchlist`, 'save', 'glass', `data-type="${type}" data-id="${id}" data-field="watchlist" data-value="true"`)}${button(`${icon('heart')} Add favorite`, 'save', 'glass', `data-type="${type}" data-id="${id}" data-field="favorite" data-value="true"`)}</div></div></section><div class="detail-layout"><section><h2>The people who bring it to life.</h2>${data.cast?.length ? castCards(data.cast) : '<p class="muted">Cast information is not available.</p>'}</section><aside class="facts"><dl><dt>Release date</dt><dd>${e(data.release_date || data.first_air_date || 'To be announced')}</dd><dt>Genres</dt><dd>${e(genreNames || 'Not listed')}</dd><dt>${type === 'movie' ? 'Running time' : 'Series status'}</dt><dd>${e(type === 'movie' ? duration || 'Not listed' : data.status || 'Not listed')}</dd></dl></aside></div><section class="reviews" id="reviews"><h2>Your take. A shared feeling.</h2><p class="muted">Loading community reviews…</p></section>${community.shell()}${type === 'movie' ? '<section class="section" id="related"><div class="section-heading"><div><h2>Keep the feeling going.</h2><p>More stories you might connect with.</p></div></div><p class="muted">Finding related films…</p></section>' : ''}`);
  reviewContext = { type, id, version };
  return { html, after: async () => {
    const jobs = [loadReviews(get, reviewContext), version === renderVersion ? community.load(type, id) : null];
    if (type === 'movie') jobs.push((async () => {
      const results = await Promise.allSettled([get(endpoint(`/movies/${id}/recommendations`)), get(endpoint(`/movies/${id}/similar`))]);
      if (version !== renderVersion) return;
      const host = document.querySelector('#related');
      const unique = new Map();
      for (const result of results) if (result.status === 'fulfilled') for (const item of result.value.results) if (item.id !== Number(id)) unique.set(item.id, item);
      host.lastElementChild.remove();
      host.insertAdjacentHTML('beforeend', unique.size ? grid([...unique.values()].slice(0, 6)) : results.every(r => r.status === 'rejected') ? publicError(results[0].reason) : '<p class="muted">Related films are not available yet.</p>');
    })());
    await Promise.allSettled(jobs);
  } };
}

function reviewCards(items, mine = false) {
  return items.map(review => `<article class="review-card">${mine ? `<a class="review-title" href="#/${e(review.mediaType)}/${review.tmdbId}">${e(review.title)}</a>` : ''}<header><div><strong>${e(review.userName || 'Member')}</strong><time>${e((review.updatedAt || review.createdAt || '').slice(0, 10))}</time></div><span class="review-score">★ ${rating(review.rating)} <span class="muted">/ 10</span></span></header>${review.text ? `<p>${e(review.text)}</p>` : '<p class="muted">A rating without a written review.</p>'}${mine ? `<a class="text-link" href="#/${e(review.mediaType)}/${review.tmdbId}">View or edit review ↗</a>` : ''}</article>`).join('');
}
async function loadReviews(get, context) {
  const { type, id, version } = context;
  const path = `/reviews/${type}/${id}`;
  const tmdbPath = `/${type === 'movie' ? 'movies' : 'tv'}/${id}/reviews`;
  // Start the public request immediately; local review editing does not wait for it.
  const tmdbRequest = get(endpoint(tmdbPath, { limit: 10 })).then(data => ({ data }), error => ({ error }));
  const [list, summary, own] = await Promise.allSettled([get(`${path}?limit=10`), get(`${path}/summary`), api.getSession() ? get(`${path}/me`, { auth: true }) : Promise.resolve({ review: null })]);
  if (version !== renderVersion) return;
  const review = own.status === 'fulfilled' ? own.value.review : null;
  const editor = !api.getSession() ? `<div class="review-editor"><h3>Every perspective matters.</h3><p>Sign in to leave a rating and share what stayed with you.</p>${button('Sign in to review', 'login')}</div>` : own.status === 'rejected' ? `<div class="review-editor">${publicError(own.reason)}</div>` : `<form class="review-editor" id="review-form" data-type="${type}" data-id="${id}"><h3>${review ? 'Your review' : 'What did you think?'}</h3><label>Your rating<select name="rating" required><option value="">Choose a rating</option>${Array.from({ length: 19 }, (_, i) => 1 + i * .5).map(n => `<option value="${n}"${selected(n, review?.rating)}>${n} / 10</option>`).join('')}</select></label><label>Your thoughts <span class="muted">Optional · up to 5,000 characters</span><textarea name="text" maxlength="5000" placeholder="The moment, the mood, the feeling…">${e(review?.text || '')}</textarea></label><p class="form-error" id="review-error" role="alert" hidden></p><button class="button primary" type="submit">${review ? 'Update review' : 'Publish review'}</button>${review ? button('Delete', 'delete-review', 'secondary', `data-type="${type}" data-id="${id}"`) : ''}</form>`;
  const stats = summary.status === 'fulfilled' ? `<span class="review-summary">${summary.value.count ? `${rating(summary.value.average_rating)} / 10 · ` : ''}${summary.value.count} Cine-Nova ratings</span>` : '';
  document.querySelector('#reviews').innerHTML = `<h2>Your take. A shared feeling.${stats}</h2><div class="review-layout">${editor}<div class="review-feeds"><section id="tmdb-reviews" aria-live="polite"><h3>TMDB reviews</h3><p class="muted">Loading reviews from TMDB…</p></section><section><h3>Cine-Nova reviews</h3>${list.status === 'fulfilled' ? `<div id="review-list">${list.value.results.length ? reviewCards(list.value.results) : '<p class="muted">No Cine-Nova reviews yet. Share your perspective.</p>'}</div>${reviewMore(list.value, path)}` : publicError(list.reason)}</section></div></div>`;
  const result = await tmdbRequest;
  if (version !== renderVersion) return;
  document.querySelector('#tmdb-reviews').innerHTML = result.error
    ? tmdbReviewError(result.error, tmdbPath) : tmdbReviewSection(result.data, tmdbPath);
}
function tmdbReviewError(error, path) {
  return `<h3>TMDB reviews</h3><p class="muted">${e(friendlyError(error))}</p>${button('Retry TMDB reviews', 'retry-tmdb-reviews', 'secondary', `data-path="${e(path)}"`)}`;
}
function tmdbReviewMore(data, path) {
  return data.page < Math.min(data.total_pages, 1000) ? button('More reviews', 'more-tmdb-reviews', 'secondary', `aria-controls="tmdb-review-list" data-path="${e(path)}" data-page="${data.page + 1}" data-language="${e(data.language)}"`) : '';
}
function tmdbReviewSection(data, path) {
  return `<h3>TMDB reviews <span class="muted">(${Number(data.total_results).toLocaleString()})</span></h3>${data.fallback_language ? '<p class="review-source-note">Showing English reviews because none are available in your selected language.</p>' : ''}<div id="tmdb-review-list">${data.results.length ? tmdbReviewCards(data.results) : '<p class="muted">No reviews on TMDB for this title yet.</p>'}</div>${tmdbReviewMore(data, path)}`;
}
function reviewMore(data, path, mine = false) {
  return data.has_more && data.next_cursor ? button('More reviews', 'more-reviews', 'secondary', `data-path="${e(path)}" data-cursor="${e(data.next_cursor)}" data-mine="${mine}"`) : '';
}
async function person(id, get) {
  const [data, credits] = await Promise.all([get(endpoint(`/people/${id}`)), get(endpoint(`/people/${id}/credits`))]);
  document.title = `${data.name} — Cine-Nova`;
  const unique = new Map();
  for (const item of [...credits.cast, ...credits.crew]) unique.set(`${item.media_type}:${item.id}`, item);
  const items = [...unique.values()].sort((a, b) => Number(b.vote_count) - Number(a.vote_count));
  return page(`<a class="detail-back" href="#/search?type=person">← Explore people</a><div class="person-heading">${imageUrl(data.profile_path) ? `<img class="person-photo" src="${imageUrl(data.profile_path)}" alt="${e(data.name)}">` : ''}<div><p class="eyebrow">${e(data.known_for_department || 'FILM & TELEVISION')}</p><h1>${e(data.name)}</h1><p class="muted">${e([data.birthday, data.place_of_birth].filter(Boolean).join(' · '))}</p></div></div><p class="biography">${e(data.biography || 'A biography is not available in your selected language.')}</p><section class="section"><div class="section-heading"><div><h2>A life in stories.</h2><p>${items.length} film and television credits · ordered by audience rating count</p></div></div>${items.length ? grid(items) : empty('No credits available.', 'Check back as more information becomes available.')}</section>`);
}

async function library(params, get) {
  const size = selectedPageSize(params);
  const intro = heading('YOUR OWN LITTLE CINEMA', 'Keep what moves you.', 'The stories you love. The ones you’ll love next.');
  if (!api.getSession()) return page(`${intro}${empty('A space for your kind of story.', 'Sign in to save movies and TV shows, build your watchlist, and find recommendations inspired by you.', button('Sign in', 'login'))}`);
  const tab = ['watchlist', 'favorite', 'recommendations', 'reviews'].includes(params.tab) ? params.tab : 'watchlist';
  const type = ['movie', 'tv'].includes(params.type) ? params.type : 'all';
  const cardType = type === 'all' ? 'movie' : type;
  const tabs = `<nav class="tabs" aria-label="Your library">${Object.entries({ watchlist: 'Watchlist', favorite: 'Favorites', recommendations: 'For you', reviews: 'My reviews' }).map(([key, label]) => `<a class="${key === tab ? 'active' : ''}" href="${route('/library', { tab: key, type })}">${label}</a>`).join('')}</nav>`;
  const prefix = intro + tabs;
  if (tab === 'reviews') {
    try {
      const data = await get('/reviews/mine?limit=10', { auth: true });
      return page(`${prefix}<div id="review-list">${data.results.length ? reviewCards(data.results, true) : empty('Your perspective belongs here.', 'Open any film or TV show to write your first review.', link('Find a film', '#/browse'))}</div>${reviewMore(data, '/reviews/mine', true)}`);
    } catch (error) { return page(`${prefix}${publicError(error)}`); }
  }
  const controls = tab === 'recommendations' ? `<form class="filters" id="recommendation-form"><label>Inspired by<select name="source">${[['all', 'Favorites & watchlist'], ['favorites', 'Favorites'], ['watchlist', 'Watchlist']].map(([value, text]) => `<option value="${value}"${selected(value, params.source || 'all')}>${text}</option>`).join('')}</select></label><button class="button secondary" type="submit">Update</button></form>` : `<div class="filters"><div class="segmented" role="group" aria-label="Library type">${[['all', 'All'], ['movie', 'Movies'], ['tv', 'TV shows']].map(([key, text]) => `<a class="${type === key ? 'active' : ''}" href="${route('/library', { tab, type: key })}">${text}</a>`).join('')}</div></div>`;
  const data = await loadPage(number => {
    const path = tab === 'recommendations' ? endpoint('/account/recommendations', { source: params.source || 'all', page: number, page_size: 20 }) : endpoint(`/account/${tab}/${type === 'all' ? 'all' : type === 'tv' ? 'tv' : 'movies'}`, { page: number });
    return get(path, { auth: true });
  }, params.page, size);
  const partial = tab === 'recommendations' && (data.partial || data.exclusions_complete === false) ? '<div class="notice">These recommendations use part of your saved collection. Some saved titles may still appear.</div>' : '';
  return page(`${prefix}${controls}${listToolbar(`${Number(data.total_results).toLocaleString()} titles`, size)}${partial}${data.results.length ? grid(data.results, tab === 'recommendations' ? 'movie' : cardType, { paged: true, removeFrom: ['watchlist', 'favorite'].includes(tab) ? tab : undefined, reason: tab === 'recommendations' }) : empty(tab === 'recommendations' ? 'Your next favorite starts with you.' : 'A little room for something great.', tab === 'recommendations' ? 'Save movies or TV shows to your favorites or watchlist to inspire recommendations.' : 'Explore a film or show and add it to your collection.', link('Explore movies', '#/browse') + ' ' + link('Explore TV shows', '#/browse?type=tv', 'secondary'))}${pager(data, '/library', { ...params, tab, type })}`);
}

async function account() {
  const session = api.getSession();
  if (!session) return page(`${heading('MAKE YOURSELF AT HOME', 'Your cinema starts here.', 'One account for your favorites, watchlist, and reviews.')}${empty('A few favorites. A world of possibility.', 'Sign in or create a Cine-Nova account to make this space yours.', button('Sign in', 'login') + ' ' + button('Create account', 'signup', 'secondary'))}`);
  return page(`${heading('A SPACE THAT’S YOURS', 'Your account.', 'Keep your stories close, wherever you find them.')}<div class="account-grid"><section class="account-panel"><p class="eyebrow">CINE-NOVA ACCOUNT</p><h2>You’re right at home.</h2><p>${e(session.email || session.phoneNumber || 'Signed-in member')}</p><p>One account for your favorites, watchlist, reviews, and ratings.</p>${button('Sign out of all devices', 'logout', 'secondary')}</section><section class="account-panel"><p class="eyebrow">YOUR COLLECTION</p><h2>Every story, in one place.</h2><p>Save a film or show and find it here whenever you come back. Discover recommendations inspired by the movies and TV shows you love.</p>${link('Open my library', '#/library')}</section></div>`);
}

async function render({ scroll = true, periodLinkId } = {}) {
  controller?.abort();
  pageCleanup?.();
  pageCleanup = null;
  controller = new AbortController();
  const signal = controller.signal;
  const version = ++renderVersion;
  reviewContext = null;
  setAccountButton();
  const { path, params } = locationState();
  const active = path === '/browse' && params.collection === 'discover' ? 'categories' : path === '/' ? 'home' : path === '/browse' || path.startsWith('/movie/') ? 'browse' : path === '/library' ? 'library' : path.startsWith('/person/') ? 'person' : path.startsWith('/tv/') ? 'tv' : params.type;
  document.querySelectorAll('[data-nav]').forEach(a => { if (a.dataset.nav === active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (!periodLinkId) main.innerHTML = loading();
  main.setAttribute('aria-busy', 'true');
  document.title = 'Cine-Nova — Find your next feeling.';
  if (scroll) window.scrollTo({ top: 0, behavior: 'instant' });
  const get = (url, options = {}) => api.request(url, { ...options, signal });
  try {
    let result;
    const match = path.match(/^\/(movie|tv|person)\/([1-9]\d*)$/);
    if (path === '/') result = await home(params, get, version);
    else if (path === '/browse') result = await browse(params, get);
    else if (path === '/search') result = await search(params, get);
    else if (path === '/library') result = await library(params, get);
    else if (path === '/account') result = await account(get);
    else if (match) result = match[1] === 'person' ? await person(match[2], get) : await detail(match[1], match[2], get, version);
    else result = page(empty('A story we couldn’t find.', 'This page doesn’t exist. There’s plenty to discover back home.', link('Back to discover', '#/')));
    if (version !== renderVersion) return;
    main.innerHTML = typeof result === 'string' ? result : result.html;
    pageCleanup = result.cleanup;
    main.setAttribute('aria-busy', 'false');
    if (scroll) main.focus({ preventScroll: true });
    if (periodLinkId) document.getElementById(periodLinkId)?.focus({ preventScroll: true });
    if (result.after) await result.after();
  } catch (error) {
    if (signal.aborted || version !== renderVersion) return;
    main.innerHTML = page(empty('A brief intermission.', friendlyError(error), button('Try again', 'retry') + ' ' + (error.status === 401 ? button('Sign in', 'login', 'secondary') : link('Back to discover', '#/', 'secondary'))));
  } finally { if (version === renderVersion) { main.setAttribute('aria-busy', 'false'); setAccountButton(); } }
}

document.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]');
  if (!target || target.disabled) return;
  const action = target.dataset.action;
  if (action === 'login' || action === 'signup') return showAuth(action);
  if (action === 'close-auth') return dialog.close();
  if (action === 'retry') return render({ scroll: false });
  if (['save', 'delete-review'].includes(action) && !api.getSession()) return showAuth();
  target.disabled = true;
  const version = renderVersion;
  try {
    if (action === 'save') {
      const { type, id, field, value } = target.dataset;
      await api.request(`/account/${field}`, { auth: true, method: 'POST', body: { media_type: type, media_id: Number(id), [field]: value !== 'false', language: preferences.language } });
      notify(value === 'false' ? 'Removed from your collection.' : `Added to your ${field === 'favorite' ? 'favorites' : 'watchlist'}.`);
      const current = locationState();
      if (value === 'false' && version === renderVersion && current.path === '/library' && (current.params.tab || 'watchlist') === field) await render({ scroll: false });
      else if (version === renderVersion) {
        // Update every visible copy of this title only after the server confirms the write.
        document.querySelectorAll('.save-button').forEach(control => {
          if (control.dataset.type !== type || control.dataset.id !== id || control.dataset.field !== field) return;
          const saved = value !== 'false';
          const state = collectionAction(field, saved);
          control.innerHTML = state.content;
          control.dataset.value = String(!saved);
          control.classList.toggle('is-saved', saved);
          control.setAttribute('aria-pressed', String(saved));
          control.setAttribute('aria-label', `${state.label}: ${control.closest('.poster-card').querySelector('.card-title').textContent}`);
        });
        if (current.path === '/') {
          void loadHomeRecommendations((url, options) => api.request(url, { ...options, signal: controller.signal }), version);
        }
      }
    } else if (action === 'logout') {
      let failed = false;
      try { await api.logout(); } catch { failed = true; }
      notify(failed ? 'Signed out on this browser. Other-device sign-out could not be confirmed.' : 'You’ve been signed out. See you at the movies.');
      if (location.hash === '#/') await render(); else location.hash = '#/';
    } else if (action === 'delete-review') {
      if (!confirm('Delete your review and rating?')) return;
      await api.request(`/reviews/${target.dataset.type}/${target.dataset.id}/me`, { auth: true, method: 'DELETE' });
      notify('Your review was deleted.');
      if (version === renderVersion) await loadReviews((path, options) => api.request(path, { ...options, signal: controller.signal }), reviewContext);
    } else if (action === 'more-tmdb-reviews' || action === 'retry-tmdb-reviews') {
      const path = target.dataset.path;
      const data = await api.request(`${path}?${qs({ language: target.dataset.language || preferences.language, page: target.dataset.page || 1, limit: 10 })}`, { signal: controller.signal });
      if (version !== renderVersion) return;
      if (action === 'retry-tmdb-reviews') document.querySelector('#tmdb-reviews').innerHTML = tmdbReviewSection(data, path);
      else {
        document.querySelector('#tmdb-review-list').insertAdjacentHTML('beforeend', tmdbReviewCards(data.results));
        target.outerHTML = tmdbReviewMore(data, path);
      }
    } else if (action === 'more-reviews') {
      const { path, cursor, mine } = target.dataset;
      const data = await api.request(`${path}?${qs({ cursor, limit: 10 })}`, { auth: mine === 'true', signal: controller.signal });
      if (version !== renderVersion) return;
      document.querySelector('#review-list').insertAdjacentHTML('beforeend', reviewCards(data.results, mine === 'true'));
      target.outerHTML = reviewMore(data, path, mine === 'true');
    }
  } catch (error) {
    if (error.name !== 'AbortError') notify(friendlyError(error));
  } finally { target.disabled = false; setAccountButton(); }
});

document.addEventListener('click', event => { community.click(event); });
document.addEventListener('submit', event => { community.submit(event); });

document.addEventListener('submit', async event => {
  const form = event.target;
  if (!['auth-form', 'search-form', 'filter-form', 'recommendation-form', 'review-form'].includes(form.id)) return;
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form));
  if (form.id === 'search-form') { location.hash = route('/search', { type: values.type, query: values.query.trim(), sort: values.type === 'person' ? undefined : values.sort, page_size: selectedPageSize(locationState().params) }); return; }
  if (form.id === 'filter-form') { location.hash = route('/browse', { collection: 'discover', ...values, page_size: selectedPageSize(locationState().params) }); return; }
  if (form.id === 'recommendation-form') { location.hash = route('/library', { tab: 'recommendations', source: values.source, page_size: selectedPageSize(locationState().params) }); return; }
  const submit = form.querySelector('[type=submit]');
  const label = submit.textContent;
  const errorElement = form.id === 'auth-form' ? document.querySelector('#auth-error') : form.querySelector('.form-error');
  errorElement.hidden = true;
  submit.disabled = true;
  if (form.id === 'auth-form') setAuthBusy(true);
  submit.textContent = 'Just a moment…';
  const version = renderVersion;
  try {
    if (form.id === 'auth-form') {
      await api.login(authMode, values.email.trim(), values.password);
      form.reset();
      dialog.close();
      notify(authMode === 'signup' ? 'Welcome to your little cinema.' : 'Welcome back.');
      await render({ scroll: false });
    } else {
      await api.request(`/reviews/${form.dataset.type}/${form.dataset.id}/me`, { auth: true, method: 'PUT', body: { rating: Number(values.rating), text: values.text } });
      notify('Your review is saved.');
      if (version === renderVersion) await loadReviews((path, options) => api.request(path, { ...options, signal: controller.signal }), reviewContext);
    }
  } catch (error) {
    errorElement.textContent = friendlyError(error);
    errorElement.hidden = false;
  } finally { if (form.id === 'auth-form') setAuthBusy(false); submit.disabled = false; submit.textContent = label; setAccountButton(); }
});

document.querySelector('#auth-forgot')?.addEventListener('click', async () => {
  const errorElement = document.querySelector('#auth-error');
  const email = document.querySelector('#auth-form input[name="email"]').value.trim();
  errorElement.hidden = true;
  if (!email) {
    errorElement.textContent = 'Enter your email above, then press Forgot password.';
    errorElement.hidden = false;
    return;
  }
  try {
    await api.request('/auth/password-reset', { method: 'POST', body: { email } });
    notify('If an account exists for this email, a reset link is on its way. Check your spam folder too.');
  } catch (error) {
    errorElement.textContent = friendlyError(error);
    errorElement.hidden = false;
  }
});

for (const providerButton of dialog.querySelectorAll('[data-provider]')) {
  providerButton.addEventListener('click', async () => {
    if (!socialClient || authBusy) return;
    const errorElement = document.querySelector('#auth-error');
    errorElement.hidden = true;
    setAuthBusy(true);
    document.querySelector('#social-status').textContent = 'Complete sign-in in the window that opens.';
    try {
      await api.loginWithProvider(() => socialClient.signIn(providerButton.dataset.provider));
      document.querySelector('#auth-form').reset();
      dialog.close();
      notify('Welcome to your little cinema.');
      await render({ scroll: false });
    } catch (error) {
      errorElement.textContent = error.status ? friendlyError(error) : socialAuthError(error);
      errorElement.hidden = false;
    } finally {
      document.querySelector('#social-status').textContent = '';
      setAuthBusy(false);
      setAccountButton();
    }
  });
}

document.addEventListener('change', event => {
  if (event.target.id === 'search-sort-select') {
    const { path, params } = locationState();
    location.hash = route(path, { ...params, sort: event.target.value, page: 1 });
    return;
  }
  if (event.target.id !== 'page-size-select') return;
  preferences.pageSize = pageSize(event.target.value);
  try { localStorage.setItem('cinenova.preferences', JSON.stringify(preferences)); } catch { /* The selection still works in memory. */ }
  const { path, params } = locationState();
  location.hash = route(path, { ...params, page: 1, page_size: preferences.pageSize });
});

document.querySelector('#account-button').addEventListener('click', () => api.getSession() ? location.hash = '#/account' : showAuth());
document.querySelector('.skip-link').addEventListener('click', event => { event.preventDefault(); main.focus(); });
dialog.addEventListener('click', event => {
  const rect = dialog.getBoundingClientRect();
  if (!authBusy && event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) dialog.close();
});
dialog.addEventListener('cancel', event => { if (authBusy) event.preventDefault(); });
dialog.addEventListener('close', () => { document.querySelector('#auth-password').value = ''; });
const languageSelect = document.querySelector('#language-select');
languageSelect.replaceChildren(...LANGUAGES.map(([value, label]) => new Option(label, value)));
languageSelect.value = preferences.language;
refreshDropdowns();
languageSelect.addEventListener('change', () => {
  preferences.language = normalizeLanguage(languageSelect.value);
  languageSelect.value = preferences.language;
  refreshDropdowns();
  try { localStorage.setItem('cinenova.preferences', JSON.stringify(preferences)); } catch { /* The selection still works in memory. */ }
  const { path, params } = locationState();
  if (params.page && params.page !== '1') location.hash = route(path, { ...params, page: 1 });
  else render({ scroll: false });
});
window.addEventListener('hashchange', () => {
  const periodLink = document.activeElement?.closest('[data-trending-period]');
  if (periodLink && periodLink.hash === location.hash) return render({ scroll: false, periodLinkId: periodLink.id });
  return render();
});
enhanceSelects();
render();
