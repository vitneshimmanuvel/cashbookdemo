import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';
import { SCHEMA_SQL } from './schemaSql.js';

function getSafeFilename(): string {
  try {
    if (import.meta.url) return fileURLToPath(import.meta.url);
  } catch {}
  return '';
}

export async function runSchemaSetup() {
  const filename = getSafeFilename();
  const dirname = filename ? path.dirname(filename) : process.cwd();
  const candidates = [
    path.join(dirname, 'schema.sql'),
    path.resolve(dirname, '../../src/db/schema.sql'),
  ];
  const schemaPath = candidates.find((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
  const sql = schemaPath ? fs.readFileSync(schemaPath, 'utf-8') : SCHEMA_SQL;
  console.log('Applying CashBook PostgreSQL schema to Neon database...');
  await pool.query(sql);
  console.log('Schema applied successfully.');
}

const currentFile = getSafeFilename();
if (!process.env.VERCEL && currentFile && process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFile)) {
  runSchemaSetup()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Failed to apply schema:', err);
      process.exit(1);
    });
}
