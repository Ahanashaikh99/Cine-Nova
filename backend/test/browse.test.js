'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { readFileSync } = require('node:fs');

// Minimal DOM boundary: run the actual app, API client, renderers and event handlers.
test('movie and TV browsing retain media type across tabs, filters, periods and pages', async t => {
  const frontend = process.env.CINENOVA_FRONTEND_DIR || resolve(__dirname, '../../frontend');
  const nodes = new Map();
  function element() {
    return { attributes: {}, listeners: {}, innerHTML: '', dataset: {},
      setAttribute(key, value) { this.attributes[key] = value; },
      removeAttribute(key) { delete this.attributes[key]; },
      addEventListener(key, callback) { this.listeners[key] = callback; },
      replaceChildren() {}, focus() {}, querySelectorAll: () => [],
    };
  }
  const nav = ['home', 'browse', 'tv', 'categories'].map(name => ({ ...element(), dataset: { nav: name } }));
  const document = { ...element(), querySelector(selector) {
    if (!nodes.has(selector)) nodes.set(selector, element());
    return nodes.get(selector);
  }, querySelectorAll: () => nav };
  const window = { ...element(), scrollTo() {} };
  const location = { hash: '#/browse?type=tv', origin: 'https://cine-nova.test' };
  const requests = [];
  let empty = false;
  const replacements = { document, window, location, localStorage: { getItem: () => null, setItem() {} },
    Option: class {}, FormData: class { constructor(form) { return Object.entries(form.values); } },
    fetch: async input => {
      const url = new URL(input, location.origin); requests.push(url);
      const isTv = url.pathname.includes('/tv/') || url.searchParams.get('type') === 'tv';
      // The combined trending feed alternates movies and TV shows, like TMDb does.
      const mixedTv = index => (url.pathname.endsWith('/trending/all') ? index % 2 === 1 : isTv);
      const page = Number(url.searchParams.get('page') || 1);
      const data = url.pathname.endsWith('/genres') ? { genres: [{ id: 10765, name: 'Sci-Fi & Fantasy' }] }
        : { page, total_pages: empty ? 0 : 3, total_results: empty ? 0 : 60,
          results: empty ? [] : Array.from({ length: 20 }, (_, index) => ({ id: (page - 1) * 20 + index + 1,
            ...(mixedTv(index) ? { name: 'Test series', first_air_date: '2026-01-01' } : { title: 'Test film', release_date: '2026-01-01' }),
            ...(url.pathname.endsWith('/keywords') || url.pathname.endsWith('/trending/all') ? { media_type: (url.pathname.endsWith('/keywords') ? index % 2 === 1 : mixedTv(index)) ? 'tv' : 'movie' } : {}), ...(url.pathname.endsWith('/keywords') ? { match_reasons: ['keyword', 'overview'], matched_overview: '<script>New York</script>' } : {}) })) };
      return new Response(JSON.stringify(data));
    },
  };
  for (const [name, value] of Object.entries(replacements)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  const main = document.querySelector('#main');
  async function settled() {
    for (let i = 0; i < 100 && main.attributes['aria-busy'] !== 'false'; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(main.attributes['aria-busy'], 'false');
    assert.doesNotMatch(main.innerHTML, /A brief intermission/);
    return main.innerHTML;
  }
  async function navigate(hash) {
    requests.length = 0; location.hash = hash;
    await window.listeners.hashchange();
    return settled();
  }
  const html = readFileSync(resolve(frontend, 'index.html'), 'utf8');
  assert.match(html, /href="#\/browse" data-nav="browse">Browse</);
  assert.doesNotMatch(html, /data-nav="tv"/);
  await import(pathToFileURL(resolve(frontend, 'app.mjs')).href);
  await settled();
  const allOutput = await navigate('#/browse');
  assert.equal(requests[0].pathname, '/api/trending/all');
  assert.match(allOutput, /MOVIES AND SHOWS, TOGETHER/);
  assert.match(allOutput, /href="#\/movie\/1"/);
  assert.match(allOutput, /href="#\/tv\/2"/);
  assert.equal(requests[0].pathname, '/api/trending/all');
  await navigate('#/browse?type=tv');
  assert.equal(requests[0].pathname, '/api/tv/trending');
  assert.equal(requests[0].searchParams.get('time_window'), 'week');
  assert.match(main.innerHTML, /YOUR NEXT GREAT SHOW/);
  assert.match(main.innerHTML, /href="#\/tv\/1"/);
  for (const label of ['Trending', 'Now playing', 'Coming soon', 'Categories']) assert.ok(main.innerHTML.includes(`>${label}</a>`));
  assert.match(main.innerHTML, /type=tv&amp;window=day/);
  assert.equal(nav.find(node => node.dataset.nav === 'browse').attributes['aria-current'], 'page');
  for (const collection of ['now-playing', 'upcoming']) {
    const output = await navigate(`#/browse?type=tv&collection=${collection}`);
    assert.equal(requests[0].pathname, `/api/tv/${collection}`);
    assert.match(output, /type=tv&amp;collection=discover/);
    assert.match(output, /TV shows to explore/);
  }
  await navigate('#/browse?type=tv&window=day');
  assert.equal(requests[0].searchParams.get('time_window'), 'day');
  const filtered = await navigate('#/browse?type=tv&collection=discover&genre=10765&year=2026&min_rating=7&sort=vote_average');
  const discover = requests.find(url => url.pathname === '/api/discover');
  assert.equal(discover.searchParams.get('type'), 'tv');
  assert.equal(discover.searchParams.get('genre'), '10765');
  assert.equal(discover.searchParams.get('year'), '2026');
  assert.equal(discover.searchParams.get('min_rating'), '7');
  assert.equal(requests.find(url => url.pathname === '/api/genres').searchParams.get('type'), 'tv');
  assert.match(filtered, /name="type" value="tv"/);
  assert.match(filtered, /First air year/);
  assert.match(filtered, /Sci-Fi &amp; Fantasy/);
  await document.listeners.submit({ target: { id: 'filter-form', values: { type: 'tv', genre: '10765', year: '2026', sort: 'vote_average' } }, preventDefault() {} });
  assert.match(location.hash, /type=tv/);
  await navigate(location.hash);
  document.listeners.change({ target: { id: 'page-size-select', value: '40' } });
  assert.match(location.hash, /type=tv/);
  await navigate(location.hash);
  assert.deepEqual(requests.filter(url => url.pathname === '/api/discover').map(url => url.searchParams.get('page')), ['1', '2']);
  const next = main.innerHTML.match(/href="([^"]*page=2[^"]*)"/)[1].replaceAll('&amp;', '&');
  assert.match(next, /type=tv/);
  assert.match(next, /genre=10765/);
  await navigate(next);
  assert.equal(requests.find(url => url.pathname === '/api/discover').searchParams.get('page'), '3');
  empty = true;
  assert.match(await navigate('#/browse?type=tv&collection=upcoming'), /No TV shows found/);
  empty = false;
  const movies = await navigate('#/browse?type=movie');
  assert.equal(requests[0].pathname, '/api/movies/trending');
  assert.match(movies, /YOUR NEXT GREAT FILM/);
  assert.match(movies, /href="#\/movie\/1"/);
  assert.match(movies, />Categories<\/a>/);
  assert.doesNotMatch(movies, /Explore by mood/);
  await navigate('#/browse?collection=discover');
  assert.equal(requests.find(url => url.pathname === '/api/genres').searchParams.get('type'), 'movie');
  const search = await navigate('#/search');
  assert.match(search, /class="active" href="#\/search\?type=keyword">Keywords/);
  assert.match(search, /name="type" value="keyword"/);
  assert.equal(requests.length, 0);
  await document.listeners.submit({ target: { id: 'search-form', values: { type: 'keyword', query: ' 뉴욕 & friends ' } }, preventDefault() {} });
  assert.match(location.hash, /type=keyword/);
  assert.match(location.hash, /query=%EB%89%B4%EC%9A%95\+%26\+friends/);
  const keywordResults = await navigate(location.hash);
  assert.equal(requests[0].pathname, '/api/search/keywords');
  assert.equal(requests[0].searchParams.get('query'), '뉴욕 & friends');
  assert.equal(requests[0].searchParams.get('sort'), 'relevance');
  assert.match(keywordResults, /value="relevance" selected>Most relevant/);
  assert.match(keywordResults, />Top rated<\/option>/);
  assert.match(keywordResults, />Most popular<\/option>/);
  assert.match(keywordResults, /href="#\/movie\/1"/);
  assert.match(keywordResults, /href="#\/tv\/2"/);
  assert.doesNotMatch(keywordResults, /href="#\/keyword\//);
  assert.match(keywordResults, /Matched: Setting \/ theme · Description/);
  assert.match(keywordResults, /&lt;script&gt;New York&lt;\/script&gt;/);
  assert.doesNotMatch(keywordResults, /<script>/);
  assert.match(keywordResults, /Description matches cover/);
  const keywordNext = keywordResults.match(/href="([^"]*page=2[^"]*)"/)[1].replaceAll('&amp;', '&');
  assert.match(keywordNext, /type=keyword/);
  await navigate(keywordNext);
  assert.equal(requests[0].pathname, '/api/search/keywords');
  for (const sort of ['vote_average', 'popularity', 'relevance']) {
    document.listeners.change({ target: { id: 'search-sort-select', value: sort } });
    assert.equal(new URL(location.hash.slice(1), location.origin).searchParams.get('page'), '1');
    const sorted = await navigate(location.hash);
    assert.equal(requests[0].searchParams.get('sort'), sort);
    assert.equal(requests[0].searchParams.get('query'), '뉴욕 & friends');
    assert.match(sorted, new RegExp(`value="${sort}" selected`));
    const sortedNext = sorted.match(/href="([^"]*page=2[^"]*)"/)[1].replaceAll('&amp;', '&');
    assert.ok(sortedNext.includes(`sort=${sort}`));
    await navigate(sortedNext);
    assert.equal(requests[0].searchParams.get('sort'), sort);
  }
  for (const [type, endpoint] of [['movie', '/api/search'], ['tv', '/api/tv/search'], ['person', '/api/people/search']]) {
    const output = await navigate(`#/search?type=${type}&query=New+York&sort=popularity`);
    assert.equal(requests[0].pathname, endpoint);
    assert.equal(requests[0].searchParams.get('sort'), type === 'person' ? null : 'popularity');
    if (type === 'person') assert.doesNotMatch(output, /id="search-sort-select"/);
    else {
      assert.match(output, /value="popularity" selected/);
      assert.match(output, /type=tv&amp;query=New\+York&amp;sort=popularity/);
      assert.match(output, /name="sort" value="popularity"/);
      await document.listeners.submit({ target: { id: 'search-form', values: { type, query: 'Another title', sort: 'popularity' } }, preventDefault() {} });
      await navigate(location.hash);
      assert.equal(requests[0].searchParams.get('sort'), 'popularity');
      assert.equal(requests[0].searchParams.get('page'), '1');
    }
  }
});
