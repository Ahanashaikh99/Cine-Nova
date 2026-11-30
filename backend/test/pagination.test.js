'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const pagination = import('../../frontend/pagination.mjs');

function source(count, transform = value => value) {
  const items = Array.from({ length: count }, (_, id) => ({ id: id + 1 }));
  const calls = [];
  return { items, calls, fetch: async page => {
    calls.push(page);
    assert.ok(page >= 1 && page <= 500, 'Requests must remain within the API page limit');
    return transform({ page, total_pages: Math.ceil(count / 20), total_results: count, results: items.slice((page - 1) * 20, page * 20) });
  } };
}

test('20, 40, and 60 item navigation visits every result exactly once, including the final partial page', async () => {
  const { loadPage } = await pagination;
  for (const size of [20, 40, 60]) {
    const fixture = source(125);
    const visited = [];
    for (let page = 1; page <= Math.ceil(125 / size); page++) {
      const data = await loadPage(fixture.fetch, page, size);
      assert.equal(data.page, page);
      assert.equal(data.total_pages, Math.ceil(125 / size));
      assert.equal(data.results.length, Math.min(size, 125 - (page - 1) * size));
      visited.push(...data.results);
    }
    assert.deepEqual(visited, fixture.items);
    assert.deepEqual(fixture.calls, [1, 2, 3, 4, 5, 6, 7]);
  }
});

test('empty collections and invalid display options safely default to the first 20 items', async () => {
  const { loadPage, pageSize } = await pagination;
  for (const value of [undefined, '18', 'invalid', 0, -1, 100]) assert.equal(pageSize(value), 20);
  assert.equal(pageSize('60'), 60);
  const empty = await loadPage(source(0).fetch, 1, 60);
  assert.deepEqual(empty.results, []);
  assert.equal(empty.total_pages, 0);
  const data = await loadPage(source(100).fetch, 'NaN', '18');
  assert.equal(data.page, 1);
  assert.equal(data.results.length, 20);
});

test('the 500-page API boundary includes its final results for all display sizes', async () => {
  const { loadPage } = await pagination;
  for (const size of [20, 40, 60]) {
    const fixture = source(12000);
    const data = await loadPage(fixture.fetch, 999999, size);
    assert.equal(data.total_pages, Math.ceil(10000 / size));
    assert.equal(data.page, data.total_pages);
    assert.equal(data.results.at(-1).id, 10000);
    assert.ok(data.results.length <= size);
  }
});

test('shrinking collections clamp stale links to the last available display page', async () => {
  const { loadPage } = await pagination;
  const data = await loadPage(source(45).fetch, 3, 40);
  assert.equal(data.page, 2);
  assert.deepEqual(data.results.map(item => item.id), [41, 42, 43, 44, 45]);
});

test('failed or aborted constituent requests fail the whole page instead of silently hiding results', async () => {
  const { loadPage } = await pagination;
  const fixture = source(100);
  for (const error of [new Error('Network unavailable'), new DOMException('Navigation cancelled', 'AbortError')]) {
    await assert.rejects(loadPage(page => page === 2 ? Promise.reject(error) : fixture.fetch(page), 1, 60), value => value === error);
  }
});

test('filtered upstream pages retain all returned items and propagate incomplete recommendation metadata', async () => {
  const { loadPage } = await pagination;
  const fixture = source(80, data => ({ ...data, results: data.results.filter(item => item.id % 5), partial: data.page === 2, exclusions_complete: data.page !== 2 }));
  const first = await loadPage(fixture.fetch, 1, 60);
  const second = await loadPage(fixture.fetch, 2, 60);
  assert.deepEqual([...first.results, ...second.results], fixture.items.filter(item => item.id % 5));
  assert.equal(first.partial, true);
  assert.equal(first.exclusions_complete, false);
});
