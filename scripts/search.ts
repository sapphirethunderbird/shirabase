/**
 * Query the corpus from the terminal.
 *
 *   npm run search -- "teamwork"
 *   npm run search -- --year 2024 "グループワーク"
 *
 * Shows which retrieval leg found each hit (vector rank vs lexical rank), which
 * is the fastest way to tell whether cross-lingual matching is doing the work
 * or whether a query is really just a keyword hit.
 */
import 'dotenv/config';
import { embedQuery, toPgVector, warmUp } from '../src/rag/embed';
import { adminClient } from '../src/rag/supabase';

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : null;
};
const year = flag('year');
const faculty = flag('faculty');
const limit = Number(flag('limit') ?? 8);
const query = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1]?.startsWith('--') !== true).join(' ');

if (!query) {
  console.error('usage: npm run search -- [--year YYYY] [--faculty NAME] [--limit N] "<query>"');
  process.exit(1);
}

await warmUp();
const db = adminClient();
const t0 = Date.now();
const qv = await embedQuery(query);
const embedMs = Date.now() - t0;

const t1 = Date.now();
const { data, error } = await db.rpc('search_chunks', {
  query_embedding: toPgVector(qv),
  query_text: query,
  match_count: limit,
  filter_year: year,
  filter_faculty: faculty,
});
const queryMs = Date.now() - t1;

if (error) {
  console.error(`search_chunks failed: ${error.message}`);
  process.exit(1);
}

console.log(`\n"${query}"  —  embed ${embedMs}ms, retrieve ${queryMs}ms, ${data.length} hits\n`);
for (const [i, r] of data.entries()) {
  const legs = [r.vec_rank ? `vec#${r.vec_rank}` : null, r.lex_rank ? `lex#${r.lex_rank}` : null]
    .filter(Boolean)
    .join(' ');
  const body = r.display_text.replace(/\s+/g, ' ').slice(0, 96);
  console.log(`${String(i + 1).padStart(2)}. ${r.title_ja} — ${r.section_path}`);
  console.log(`    ${r.score.toFixed(4)}  ${legs.padEnd(18)} ${r.year} ${r.term ?? ''}`);
  console.log(`    ${body}…\n`);
}
process.exit(0);
