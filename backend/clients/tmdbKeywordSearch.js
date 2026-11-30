'use strict';
const NodeCache = require('node-cache');
const aliases = require('../config/searchAliases.json');
const { searchSort, sortResults } = require('./searchSort');
const normalize = text => String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const key = item => `${item.media_type}:${item.id}`;
const SOURCE_PAGES = 5;
const SEED_PAGES = 2;

async function batch(jobs) {
  const results = new Array(jobs.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, async () => {
    while (cursor < jobs.length) {
      const index = cursor++;
      try { results[index] = { value: await jobs[index]() }; }
      catch (error) { results[index] = { error }; }
    }
  }));
  return results;
}

function createKeywordSearch({ request, number, language, optionsObject, invalid, badResponse, movieSummary }) {
  // Only public catalog responses enter this bounded, process-local overview index.
  const catalog = new Map();
  const snapshots = new NodeCache({ stdTTL: 300, checkperiod: 0, useClones: true });
  const pending = new Map();
  let generation = 0;
  const validItem = (item, type) => item && Number.isInteger(item.id) && item.id > 0
    && typeof item[type === 'movie' ? 'title' : 'name'] === 'string';
  const validatePage = type => data => {
    if (!Number.isInteger(data.page) || data.page < 1 || !Number.isInteger(data.total_pages) || data.total_pages < 0
      || !Number.isInteger(data.total_results) || data.total_results < 0 || !Array.isArray(data.results)
      || !data.results.every(item => validItem(item, type))) badResponse();
  };
  function summary(item, type) {
    return { ...(type === 'movie' ? movieSummary(item) : {
      id: item.id, name: item.name, original_name: item.original_name, first_air_date: item.first_air_date || null,
      overview: item.overview || '', poster_path: item.poster_path || null,
      vote_average: item.vote_average ?? null, vote_count: item.vote_count || 0, genre_ids: item.genre_ids || [],
      popularity: item.popularity ?? null,
    }), media_type: type };
  }
  function observe(endpoint, params, data) {
    const type = endpoint.match(/^\/(?:search|discover|trending)\/(movie|tv)(?:\/|$)/)?.[1]
      || endpoint.match(/^\/(movie|tv)\/(?:\d+|popular|now_playing|upcoming|on_the_air)$/)?.[1];
    if (!type) return;
    for (const item of data.results || [data]) {
      if (!validItem(item, type)) continue;
      const indexKey = `${params.language || 'en-US'}:${type}:${item.id}`;
      if (item.adult === true) { catalog.delete(indexKey); continue; }
      catalog.delete(indexKey);
      catalog.set(indexKey, { item: summary(item, type), language: params.language || 'en-US' });
      if (catalog.size > 20000) catalog.delete(catalog.keys().next().value);
    }
  }
  async function build(query, displayLanguage) {
    const group = aliases.find(values => values.some(value => normalize(value) === query));
    const terms = [...new Set([query, ...(group || []).map(normalize)])];
    // Alias lookup is explicit vocabulary, not an automatic translator.
    const lookupTerms = [...new Set([query, ...(group ? [group[0]] : [])])];
    const overviewLanguages = [...new Set([displayLanguage, /[가-힣]/.test(query) ? 'ko-KR' : displayLanguage])];
    const matches = new Map();
    const failures = [];
    let truncated = false;
    let successes = 0;
    function add(item, reason, score) {
      if (item.adult === true) return;
      const existing = matches.get(key(item));
      if (!existing) matches.set(key(item), { item, score, reasons: [reason] });
      else {
        if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
        existing.score = Math.max(existing.score, score);
      }
    }
    async function collect(jobs) {
      const values = [];
      for (const result of await batch(jobs)) {
        if (result.error) failures.push(result.error);
        else { successes++; values.push(result.value); }
      }
      return values;
    }
    async function pages(endpoint, params, type, limit, visit) {
      const first = await request(endpoint, { ...params, page: 1 }, validatePage(type));
      visit(first.results);
      if (first.total_pages > limit) truncated = true;
      const rest = await collect(Array.from({ length: Math.max(0, Math.min(first.total_pages, limit) - 1) }, (_, index) => async () => {
        const data = await request(endpoint, { ...params, page: index + 2 }, validatePage(type));
        visit(data.results);
      }));
      return rest;
    }
    const keywordIds = new Set();
    // Gather keyword IDs and direct title matches; also seed description coverage for a fresh server.
    const keywordJobs = lookupTerms.map(term => async () => {
      await pages('/search/keyword', { query: term }, 'tv', 2, items => {
        for (const item of items) keywordIds.add(item.id);
      });
    });
    const titleJobs = lookupTerms.flatMap(term => ['movie', 'tv'].map(type => () => pages(`/search/${type}`,
      { query: term, language: displayLanguage, include_adult: false }, type, SOURCE_PAGES,
      items => items.filter(item => item.adult !== true).forEach(item => add(summary(item, type), 'title', 1)))));
    const seedJobs = overviewLanguages.flatMap(locale => ['movie', 'tv'].map(type => async () => {
      // Seed limits describe coverage, not truncation of query-specific matches.
      for (let page = 1; page <= SEED_PAGES; page++) {
        const data = await request(`/discover/${type}`, { language: locale, include_adult: false, sort_by: 'popularity.desc', page }, validatePage(type));
        if (page >= data.total_pages) break;
      }
    }));
    await collect([...keywordJobs, ...titleJobs, ...seedJobs]);
    if (keywordIds.size) await collect(['movie', 'tv'].map(type => () => pages(`/discover/${type}`,
      { language: displayLanguage, include_adult: false, sort_by: 'popularity.desc', with_keywords: [...keywordIds].sort((a, b) => a - b).join('|') },
      type, SOURCE_PAGES, items => items.filter(item => item.adult !== true).forEach(item => add(summary(item, type), 'keyword', 3)))));
    // Prefer metadata in the selected UI language while matching any collected translation.
    const preferred = new Map([...catalog.values()].filter(entry => entry.language === displayLanguage).map(entry => [key(entry.item), entry.item]));
    for (const { item } of catalog.values()) {
      const overview = normalize(item.overview);
      if (terms.some(term => overview.includes(term))) {
        const candidate = preferred.get(key(item)) || item;
        add(candidate, 'overview', 2);
        const match = matches.get(key(item));
        match.excerpt = item.overview;
      }
    }
    if (!successes && failures.length) throw failures[0];
    const results = [...matches.values()].sort((a, b) => b.score - a.score
      || (b.item.vote_count || 0) - (a.item.vote_count || 0) || key(a.item).localeCompare(key(b.item)))
      .map(({ item, reasons, excerpt }) => ({ ...item, match_reasons: reasons, ...(excerpt ? { matched_overview: excerpt } : {}) }));
    return { results, partial: failures.length > 0 || truncated, truncated, failed_sources: failures.length,
      overview_scope: 'collected_catalog', indexed_titles: new Set([...catalog.values()].map(entry => key(entry.item))).size };
  }
  return {
    observe,
    clear() { generation++; catalog.clear(); snapshots.flushAll(); pending.clear(); },
    async searchByKeyword(text, options = {}) {
      optionsObject(options, ['page', 'language', 'sort']);
      const sort = searchSort(options.sort, invalid);
      if (typeof text !== 'string' || !text.trim() || text.trim().length > 500) invalid('query must contain 1 to 500 characters');
      const query = normalize(text);
      const page = number(options.page ?? 1, 'page', 1, 500, true);
      const locale = language(options.language);
      const cacheKey = JSON.stringify([query, locale]);
      let data = snapshots.get(cacheKey);
      if (!data) {
        if (!pending.has(cacheKey)) {
          const started = generation;
          const work = build(query, locale).then(value => {
            if (started === generation) {
              if (snapshots.keys().length >= 100) snapshots.del(snapshots.keys()[0]);
              snapshots.set(cacheKey, value);
            }
            return value;
          });
          pending.set(cacheKey, work);
        }
        const work = pending.get(cacheKey);
        try { data = await work; }
        finally { if (pending.get(cacheKey) === work) pending.delete(cacheKey); }
      }
      const results = sortResults(data.results, sort);
      return structuredClone({ ...data, page, sort, total_pages: Math.ceil(results.length / 20), total_results: results.length,
        results: results.slice((page - 1) * 20, page * 20) });
    },
  };
}
module.exports = { createKeywordSearch };
