export const PAGE_SIZES = [20, 40, 60];
export const pageSize = value => PAGE_SIZES.includes(Number(value)) ? Number(value) : 20;

// Combine whole API pages so navigation never drops the remainder of a page.
export async function loadPage(fetchPage, requestedPage = 1, requestedSize = 20) {
  const size = pageSize(requestedSize);
  const group = size / 20;
  const number = Number(requestedPage);
  let page = Number.isSafeInteger(number) && number > 0 ? Math.min(number, Math.ceil(500 / group)) : 1;
  const initialPage = (page - 1) * group + 1;
  const first = await fetchPage(initialPage);
  const sourcePages = Math.min(first.total_pages, 500);
  const totalPages = Math.ceil(sourcePages / group);
  page = Math.min(page, Math.max(totalPages, 1));
  const start = (page - 1) * group + 1;
  const pages = Array.from({ length: Math.max(0, Math.min(group, sourcePages - start + 1)) }, (_, index) => start + index);
  const responses = await Promise.allSettled(pages.map(number => number === initialPage ? first : fetchPage(number)));
  const failure = responses.find(response => response.status === 'rejected');
  if (failure) throw failure.reason;
  const data = responses.map(response => response.value);
  return {
    ...first, page, page_size: size, total_pages: totalPages,
    results: data.flatMap(response => response.results),
    ...(data.some(response => response.partial) ? { partial: true } : {}),
    ...(data.some(response => response.exclusions_complete === false) ? { exclusions_complete: false } : {}),
  };
}
