'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTmdbClient } = require('../tmdbClient');

test('trending/all returns only movies and TV shows, dropping people', async () => {
  const seen = [];
  const client = createTmdbClient({
    token: 'test-token',
    fetchImpl: async (url) => {
      seen.push(new URL(url).pathname);
      return new Response(JSON.stringify({ page: 1, total_pages: 1, total_results: 3, results: [
        { id: 1, media_type: 'movie', title: 'Film', poster_path: null, release_date: '2020-01-01', vote_average: 7 },
        { id: 2, media_type: 'person', name: 'Actor', known_for: [] },
        { id: 3, media_type: 'tv', name: 'Show', poster_path: null, first_air_date: '2021-01-01', vote_average: 8 },
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const data = await client.getTrendingAll('week');
  assert.deepEqual(data.results.map(item => item.media_type), ['movie', 'tv']);
  assert.deepEqual(seen, ['/3/trending/all/week']);
});
