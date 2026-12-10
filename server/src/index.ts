import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import multer from 'multer';
import dotenv from 'dotenv';
import { pool } from './db/pool.js';
import { requireAuth } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import businessRoutes from './routes/businesses.js';
import bookRoutes from './routes/books.js';
import entryRoutes from './routes/entries.js';
import partyRoutes from './routes/parties.js';
import reportRoutes from './routes/reports.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isVercel = Boolean(process.env.VERCEL);
const uploadsDir = isVercel ? '/tmp/cashbook-uploads' : path.resolve(__dirname, '../uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

const app = express();
const PORT = Number(process.env.PORT || 4000);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);
app.use(
  cors({
    origin: isVercel
      ? true
      : process.env.CLIENT_URL
      ? [process.env.CLIENT_URL, 'http://localhost:5173', 'http://127.0.0.1:5173']
      : true,
    credentials: true,
  })
);
app.use(express.json({ limit: '5mb' }));
app.use('/uploads', express.static(uploadsDir));

// Receipt / Bill Attachment Upload
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '');
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.pdf'].includes(ext) ? ext : '.bin';
    cb(null, `receipt-${Date.now()}-${Math.round(Math.random() * 1e6)}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only PNG, JPG, WebP images and PDF receipts are supported'));
  },
});

app.get('/api/health', async (_req, res) => {
  try {
    const dbCheck = await pool.query('SELECT NOW() AS now');
    return res.json({ status: 'ok', database: 'connected', serverTime: dbCheck.rows[0].now });
  } catch (err) {
    console.error('Health check DB error:', err);
    return res.status(503).json({ status: 'degraded', database: 'disconnected' });
  }
});

app.post('/api/uploads', requireAuth, upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No receipt file provided' });
  }
  return res.status(201).json({
    url: `/uploads/${req.file.filename}`,
    name: req.file.originalname,
    size: req.file.size,
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/businesses', businessRoutes);
app.use('/api/businesses/:businessId/books', bookRoutes);
app.use('/api/businesses/:businessId', entryRoutes);
app.use('/api/businesses/:businessId', partyRoutes);
app.use('/api/businesses/:businessId/reports', reportRoutes);

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled API error:', err);
  res.status(400).json({ error: err.message || 'Unexpected server error' });
});

if (!isVercel) {
  app.listen(PORT, () => {
    console.log(`CashBook API running on http://localhost:${PORT}`);
  });
}

export default app;
