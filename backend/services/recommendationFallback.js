'use strict';

// TMDb uses the same IDs for these genres in both catalogs.
const sharedGenres = new Set([16, 18, 35, 37, 80, 99, 9648, 10751]);
// TMDb combines some movie genres into broader TV genres.
const genreFamilies = [
  { movie: [28, 12], tv: [10759] },   // Action & Adventure
  { movie: [878, 14], tv: [10765] },  // Sci-Fi & Fantasy
  { movie: [10752], tv: [10768] },    // War & Politics
];

function genresForType(id, from, to) {
  if (from === to || sharedGenres.has(id)) return [id];
  return genreFamilies.find(family => family[from].includes(id))?.[to] ?? [];
}

async function fillMissingType({ type, seeds, savedGenres, saved, source, language, client }) {
  const signals = new Map();
  for (const [key, seed] of seeds) {
    const weight = source !== 'watchlist' && seed.sources.includes('favorites') ? 2 : 1;
    const mapped = (savedGenres.get(key) ?? []).flatMap(id => genresForType(id, seed.media_type, type));
    for (const id of new Set(mapped)) {
      const signal = signals.get(id) ?? { weight: 0, seeds: new Set() };
      signal.weight += weight;
      signal.seeds.add(seed);
      signals.set(id, signal);
    }
  }
  const topGenres = [...signals.keys()].sort((a, b) => signals.get(b).weight - signals.get(a).weight).slice(0, 3);
  function unseen(items) {
    const seen = new Set(saved.keys());
    return items.filter(item => {
      const key = `${type}:${item.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  let failures = 0;
  if (topGenres.length) {
    const discover = type === 'tv' ? 'discoverTv' : 'discoverMovies';
    try {
      const data = await client[discover]({ genreIds: topGenres, genreMode: 'or', language, sortBy: 'popularity.desc' });
      const matches = unseen(data.results).flatMap((item, index) => {
        const genres = topGenres.filter(id => item.genre_ids?.includes(id));
        if (!genres.length) return [];
        const matchedSeeds = new Set(genres.flatMap(id => [...signals.get(id).seeds]));
        const reasons = [...matchedSeeds].map(seed => ({ ...seed, relations: ['genre'] }));
        const weight = genres.reduce((sum, id) => sum + signals.get(id).weight, 0);
        return [{ ...item, media_type: type, recommendation_score: Number((weight / (61 + index)).toFixed(8)), reasons }];
      });
      if (matches.length) return { results: matches.sort((a, b) => b.recommendation_score - a.recommendation_score), failures };
    } catch { failures++; }
  }
  const trending = type === 'tv' ? 'getTrendingTv' : 'getTrendingMovies';
  try {
    const data = await client[trending]('week', { language });
    const results = unseen(data.results).map(item => ({ ...item, media_type: type,
      recommendation_score: 0, reasons: [], recommendation_basis: 'trending' }));
    return { results, failures };
  } catch { return { results: [], failures: failures + 1 }; }
}

module.exports = { fillMissingType };
