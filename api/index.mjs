// Vercel serverless function: serves every /api/* and /uploads/* request
// with the compiled Express app from server/dist (built by buildCommand).
import app from '../server/dist/index.js';

export default app;
