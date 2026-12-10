import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runSchemaSetup() {
  const candidates = [
    path.join(__dirname, 'schema.sql'),
    path.resolve(__dirname, '../../src/db/schema.sql'),
  ];
  const schemaPath = candidates.find((p) => fs.existsSync(p));
  if (!schemaPath) {
    throw new Error(`schema.sql not found in: ${candidates.join(', ')}`);
  }
  const sql = fs.readFileSync(schemaPath, 'utf-8');
  console.log('Applying CashBook PostgreSQL schema to Neon database...');
  await pool.query(sql);
  console.log('Schema applied successfully.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runSchemaSetup()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Failed to apply schema:', err);
      process.exit(1);
    });
}
