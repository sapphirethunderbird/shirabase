/**
 * Verifies the Supabase credentials in .env without ever printing them.
 *
 *   npx vite-node scripts/check-env.ts
 *
 * Checks that each variable is present and well-formed, that both keys can
 * actually reach the project, and — the one that matters most — that the
 * publishable key is confined by RLS while the secret key is not.
 */
import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const ok = (m: string) => console.log(`  \x1b[32m✓\x1b[0m ${m}`);
const bad = (m: string) => console.log(`  \x1b[31m✗\x1b[0m ${m}`);

let failed = false;
const fail = (m: string) => {
  bad(m);
  failed = true;
};

const warn = (m: string) => console.log(`  \x1b[33m!\x1b[0m ${m}`);

/** Classify a key by prefix only — never print or log the value itself. */
function shape(v: string): 'publishable' | 'secret' | 'legacy-jwt' | 'unrecognised' {
  // The length guards matter: a bare `sb_secret_` left over from the template
  // starts with the right prefix and would otherwise report as a valid key.
  if (v.startsWith('sb_publishable_') && v.length > 24) return 'publishable';
  if (v.startsWith('sb_secret_') && v.length > 20) return 'secret';
  if (v.startsWith('eyJ') && v.length > 100) return 'legacy-jwt';
  return 'unrecognised';
}

const url = process.env.SUPABASE_URL ?? '';
// New keys take precedence; the legacy names are still read so an older
// project keeps working until it migrates.
const anon = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

console.log('\nenvironment');
if (!url) fail('SUPABASE_URL is empty');
else if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)) fail(`SUPABASE_URL looks wrong: ${url}`);
else ok(`SUPABASE_URL → ${url}`);

if (process.env.VITE_SUPABASE_URL !== url) fail('VITE_SUPABASE_URL should match SUPABASE_URL');
else ok('VITE_SUPABASE_URL matches');

if (!anon) fail('VITE_SUPABASE_PUBLISHABLE_KEY is empty');
else if (shape(anon) === 'secret') fail('VITE_SUPABASE_PUBLISHABLE_KEY holds an sb_secret_ key — that is the master key, and VITE_ publishes it');
else if (shape(anon) === 'unrecognised') fail('VITE_SUPABASE_PUBLISHABLE_KEY is not a recognised Supabase key');
else ok(`VITE_SUPABASE_PUBLISHABLE_KEY present (${shape(anon)}, ${anon.length} chars)`);

if (!secret) fail('SUPABASE_SECRET_KEY is empty');
else if (secret === anon) fail('secret key is identical to the publishable key — wrong value copied');
else if (shape(secret) === 'publishable') fail('SUPABASE_SECRET_KEY holds an sb_publishable_ key — ingest writes will be refused by RLS');
else if (shape(secret) === 'unrecognised') fail('SUPABASE_SECRET_KEY is not a recognised Supabase key');
else ok(`SUPABASE_SECRET_KEY present (${shape(secret)}, ${secret.length} chars)`);

// Legacy JWTs still work, but stop functioning at the end of 2026.
if (shape(anon) === 'legacy-jwt' || shape(secret) === 'legacy-jwt') {
  warn('using legacy JWT keys (anon / service_role) — these are deprecated and');
  warn('stop working at the end of 2026. Migrate in Dashboard → Settings → API Keys.');
}

// The one mistake that silently publishes a master key to every visitor.
for (const [k, v] of Object.entries(process.env)) {
  if (k.startsWith('VITE_') && v && v === secret) {
    fail(`${k} contains the secret key — Vite would inline it into the client bundle`);
  }
}

if (failed) {
  console.log('\nFix the above, then re-run.\n');
  process.exit(1);
}

console.log('\nconnectivity');
const anonDb = createClient(url, anon);
const adminDb = createClient(url, secret, { auth: { persistSession: false } });

const { error: schemaErr } = await adminDb.from('courses').select('year').limit(1);
if (schemaErr) fail(`secret key cannot read courses: ${schemaErr.message}`);
else ok('secret key reaches the project and the schema is applied');

const { error: anonErr } = await anonDb.from('courses').select('year').limit(1);
if (anonErr) fail(`publishable key cannot read the public corpus: ${anonErr.message}`);
else ok('publishable key can read the public corpus (RLS select policy works)');

console.log('\nRLS boundary');
// A write with the publishable key must be refused. If this succeeds, the corpus is
// world-writable and something is wrong with the policies.
const { error: writeErr } = await anonDb
  .from('courses')
  .insert({ year: '1900', course_no: '0000000000', edition: 'ja', raw: {} });
if (writeErr) ok(`publishable-key writes are blocked by RLS (${writeErr.code ?? 'refused'})`);
else fail('publishable key WROTE to courses — the corpus is world-writable, check the policies');

const { error: privateErr } = await anonDb.from('user_courses').select('user_id').limit(1);
const leaked = !privateErr && (await anonDb.from('user_courses').select('user_id').limit(1)).data?.length;
if (leaked) fail('publishable key can read user_courses — private data is exposed');
else ok('publishable key sees no rows in user_courses');

console.log(failed ? '\nSome checks failed.\n' : '\nAll good — ready to ingest.\n');
process.exit(failed ? 1 : 0);
