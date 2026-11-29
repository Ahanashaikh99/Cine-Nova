//For input errors: new HttpError(400, 'message')
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function notFound(req, res) {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
}


function errorHandler(err, req, res, next) {
  const status = err.status || 500;
  if (status >= 500) console.error({ name: err.name, code: err.code, status });
  // tmdbClient (TmdbError) sets `retryAfter` when TMDb answers 429 (too many requests)
  if (err.retryAfter !== undefined) res.set('Retry-After', String(err.retryAfter));
  const message = err.type === 'entity.parse.failed' ? 'Invalid JSON body'
    : status >= 500 && !(err instanceof HttpError) && err.name !== 'TmdbError' ? 'Internal Server Error'
    : err.message || 'Internal Server Error';
  res.status(status).json({ error: message });
}

module.exports = { HttpError, notFound, errorHandler };
