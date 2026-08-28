/**
 * Ingest syllabus PDFs: parse → chunk → embed → upsert.
 *
 *   npm run ingest -- samples/*.pdf
 *   npm run ingest -- --edition en path/to/english-edition.pdf
 *
 * Idempotent: re-ingesting a course replaces its rows rather than duplicating
 * them, so this is safe to re-run after any parser or chunker change (and it
 * must be re-run after either, since both change what gets embedded).
 */
import 'dotenv/config';
import { basename } from 'node:path';
import { extractRowsFromFile } from '../src/pdf/extractRowsNode';
import { parseSyllabus } from '../src/pdf/parseSyllabus';
import { needsOcr } from '../src/pdf/normalizeText';
import { chunkCourse } from '../src/rag/chunk';
import { embedPassages, toPgVector, EMBEDDING_MODEL_ID, warmUp } from '../src/rag/embed';
import { adminClient } from '../src/rag/supabase';
import type { Course, Edition } from '../src/data/types';

const argv = process.argv.slice(2);
const editionFlag = argv.indexOf('--edition');
const cliEdition = editionFlag >= 0 ? (argv[editionFlag + 1] as Edition) : undefined;
// Guard the -1 case: without --edition, `editionFlag + 1` is 0 and would
// silently swallow the first file.
const editionValueAt = editionFlag >= 0 ? editionFlag + 1 : -1;
const files = argv.filter((a, i) => !a.startsWith('--') && i !== editionValueAt);

if (!files.length) {
  console.error('usage: npm run ingest -- [--edition ja|en] <pdf>...');
  process.exit(1);
}

const db = adminClient();

/** The syllabus text we judge decoding quality on — headers and labels are
 *  parser-generated and would mask a garbled body. */
const bodyText = (c: Course) =>
  [c.overview, c.goals, ...c.weeks.map((w) => `${w.title}${w.content}`)].join('');

async function ingest(path: string): Promise<void> {
  const label = basename(path);
  const course = parseSyllabus(await extractRowsFromFile(path));
  const edition: Edition = cliEdition ?? course.edition ?? 'ja';

  if (!/^\d{10}$/.test(course.id)) {
    console.warn(`  ! ${label}: no 時間割番号 found (got "${course.id}") — skipping`);
    return;
  }

  const garbled = needsOcr(bodyText(course));
  const chunks = chunkCourse(course, edition);

  const { error: courseErr } = await db.from('courses').upsert(
    {
      year: course.year,
      course_no: course.id,
      edition,
      faculty: course.faculty,
      term: course.term,
      schedule: course.schedule,
      title_ja: course.titleJa,
      title_en: course.titleEn,
      credits: course.credits || null,
      language: course.language,
      instructor: course.instructor,
      target_year: course.targetYear,
      division: course.division,
      raw: course,
      parse_warnings: course.parseWarnings,
      needs_ocr: garbled,
    },
    { onConflict: 'year,course_no,edition' },
  );
  if (courseErr) throw new Error(`${label}: upsert course failed — ${courseErr.message}`);

  // Chunk ids are serial, so replace rather than upsert. Scoped to this
  // course/edition, which is what makes re-ingest idempotent.
  const { error: delErr } = await db
    .from('chunks')
    .delete()
    .match({ year: course.year, course_no: course.id, edition });
  if (delErr) throw new Error(`${label}: clearing old chunks failed — ${delErr.message}`);

  if (garbled) {
    console.warn(`  ! ${label}: decoded badly (needs_ocr) — stored, but not indexed`);
    return;
  }

  const vectors = await embedPassages(chunks.map((c) => c.text));
  const { error: chunkErr } = await db.from('chunks').insert(
    chunks.map((c, i) => ({
      year: c.year,
      course_no: c.courseNo,
      edition: c.edition,
      kind: c.kind,
      week_no: c.weekNo ?? null,
      section_path: c.sectionPath,
      context_header: c.contextHeader,
      text: c.text,
      display_text: c.displayText,
      lang: c.lang,
      embedding: toPgVector(vectors[i]),
      embedding_model: EMBEDDING_MODEL_ID,
    })),
  );
  if (chunkErr) throw new Error(`${label}: inserting chunks failed — ${chunkErr.message}`);

  const warn = course.parseWarnings.length ? `  (warnings: ${course.parseWarnings.join(', ')})` : '';
  console.log(`  ✓ ${course.id} ${course.titleJa} — ${chunks.length} chunks [${edition}]${warn}`);
}

console.log(`\ningesting ${files.length} file(s) with ${EMBEDDING_MODEL_ID}`);
await warmUp();

let failures = 0;
for (const f of files) {
  try {
    await ingest(f);
  } catch (err) {
    failures++;
    console.error(`  ✗ ${basename(f)}: ${err instanceof Error ? err.message : err}`);
  }
}

const { count } = await db.from('chunks').select('*', { count: 'exact', head: true });
console.log(`\ncorpus now holds ${count ?? '?'} chunks. ${failures} failure(s).\n`);
process.exit(failures ? 1 : 0);
