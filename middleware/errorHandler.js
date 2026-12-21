function errorHandler(err, req, res, _next) {
  console.error('[Error]', err.message);
  const status = err.status || 500;
  const message = process.env.NODE_ENV === 'production' && status === 500 ? 'Internal server error' : err.message;

  if (req.originalUrl.startsWith('/api/')) {
    return res.status(status).json({ error: message });
  }
  return res.status(status).send(`<h1>${status}</h1><p>${message}</p>`);
}

module.exports = errorHandler;
