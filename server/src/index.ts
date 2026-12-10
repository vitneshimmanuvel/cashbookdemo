import express from 'express';
import type { Request, Response, NextFunction } from 'express';

// Thin entry point: load the real app lazily so a startup crash on Vercel
// is reported as JSON instead of an opaque FUNCTION_INVOCATION_FAILED.
let startupError: unknown = null;
const appPromise = import('./app.js')
  .then((m) => m.default)
  .catch((err) => {
    startupError = err;
    console.error('CashBook API failed to start:', err);
    return null;
  });

const server = express();

server.use(async (req: Request, res: Response, next: NextFunction) => {
  const app = await appPromise;
  if (!app) {
    return res.status(500).json({
      error: 'API failed to start',
      detail: startupError instanceof Error ? startupError.message : String(startupError),
    });
  }
  return app(req, res, next);
});

export default server;
