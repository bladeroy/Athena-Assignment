export function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

export function notFound(req, res) {
  res.status(404).json({ error: 'Route not found' });
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  if (error.status) {
    return res.status(error.status).json({ error: error.message });
  }

  if (error.code === '23503') {
    return res.status(400).json({ error: 'Referenced record does not exist' });
  }

  if (error.code === '23505') {
    return res.status(409).json({ error: 'Record already exists' });
  }

  console.error(error);
  return res.status(500).json({ error: 'Internal server error' });
}
