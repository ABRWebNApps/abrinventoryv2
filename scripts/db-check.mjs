// scripts/db-check.mjs
// Verifies .env is present, well-formed and that the app's single Supabase
// client can actually read the tables the code uses. Prints OK or the error.
// Never prints key or URL values.
//
//   npm run db:check

import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
config({ path: path.join(root, '.env') });

const url = process.env.VITE_SUPABASE_URL;
const key = process.env.VITE_SUPABASE_ANON_KEY;

const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };

if (!url) fail('VITE_SUPABASE_URL is missing from .env');
if (!key) fail('VITE_SUPABASE_ANON_KEY is missing from .env');
if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url)) {
  fail('VITE_SUPABASE_URL is not a Supabase project URL (expected https://<ref>.supabase.co)');
}
console.log('env        : OK (URL well-formed, key present, lengths',
            url.length, '/', key.length, ')');

const supabase = createClient(url.replace(/\/$/, ''), key, {
  auth: { persistSession: false },
});

// Tables the app queries (services/storage.ts).
const EXPECTED = ['items', 'profiles', 'sales', 'users', 'settings', 'activity_logs'];

let bad = 0;
for (const table of EXPECTED) {
  // A real select rather than a HEAD count: some PostgREST configs return a null
  // count for HEAD requests, and a null here would look like a broken table.
  const { data, error } = await supabase.from(table).select('*').limit(1000);
  if (error) {
    bad++;
    console.log(`  ${table.padEnd(14)} MISSING/UNREADABLE  (${error.code || ''} ${error.message})`);
  } else {
    console.log(`  ${table.padEnd(14)} OK  rows=${data.length}${data.length === 1000 ? '+' : ''}`);
  }
}

if (bad > 0) {
  console.error(`\nFAIL: ${bad} of ${EXPECTED.length} required tables unusable.`);
  console.error('Run supabase/migrations/0000_base_schema.sql in the Supabase SQL editor.');
  process.exit(1);
}
console.log('\nOK');
