import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Pool } = pg;

function cleanRawDatabaseUrl(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  let cleaned = rawUrl.trim();
  // Handle accidental "psql '...'" paste or wrapping quotes in env vars
  if (/^psql\s+/i.test(cleaned)) {
    cleaned = cleaned.replace(/^psql\s+/i, '').trim();
  }
  if (
    (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
    (cleaned.startsWith('"') && cleaned.endsWith('"'))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

function normalizeDatabaseUrl(rawUrl: string | undefined): string {
  const cleaned = cleanRawDatabaseUrl(rawUrl);
  if (!cleaned) {
    throw new Error(
      'DATABASE_URL environment variable is not configured. Add it in Vercel Project Settings -> Environment Variables and redeploy.'
    );
  }
  try {
    const parsed = new URL(cleaned);
    // node-postgres pure JS driver does not support SCRAM channel_binding=require directly
    parsed.searchParams.delete('channel_binding');
    if (parsed.searchParams.get('sslmode') === 'require') {
      parsed.searchParams.set('sslmode', 'verify-full');
    }
    return parsed.toString();
  } catch {
    return cleaned;
  }
}

let cachedPool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (cachedPool) return cachedPool;
  const connectionString = normalizeDatabaseUrl(process.env.DATABASE_URL);
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  cachedPool = new Pool({
    connectionString,
    ssl:
      connectionString.includes('localhost') || connectionString.includes('127.0.0.1')
        ? false
        : { rejectUnauthorized: false },
    max: isServerless ? 3 : 10,
    idleTimeoutMillis: isServerless ? 10000 : 30000,
    connectionTimeoutMillis: 15000,
  });
  cachedPool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err);
  });
  return cachedPool;
}

// Lazy proxy so importing pool never crashes serverless startup if env vars are missing
export const pool = new Proxy({} as pg.Pool, {
  get(_target, prop) {
    const instance = getPool();
    const value = Reflect.get(instance, prop, instance);
    return typeof value === 'function' ? value.bind(instance) : value;
  },
});

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<pg.QueryResult<T>> {
  return getPool().query<T>(text, params);
}
