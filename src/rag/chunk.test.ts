import { describe, it, expect } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { clusterRows, type PositionedItem, type Row } from '../pdf/rowCluster';
import { parseSyllabus } from '../pdf/parseSyllabus';
import type { Course } from '../data/types';
import { chunkCourse } from './chunk';

const SAMPLES_DIR = fileURLToPath(new URL('../../samples', import.meta.url));
const CMAP_URL = fileURLToPath(new URL('../../node_modules/pdfjs-dist/cmaps/', import.meta.url));

async function extractRowsNode(path: string): Promise<Row[]> {
  const doc = await getDocument({
    data: new Uint8Array(readFileSync(path)),
    cMapUrl: CMAP_URL,
    cMapPacked: true,
  }).promise;
  const rows: Row[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: PositionedItem[] = (content.items as Array<Record<string, unknown>>)
      .filter((it) => 'str' in it)
      .map((it) => ({
        str: it.str as string,
        x: (it.transform as number[])[4],
        y: (it.transform as number[])[5],
      }));
    rows.push(...clusterRows(items, p));
  }
  return rows;
}

const parse = async (file: string): Promise<Course> =>
  parseSyllabus(await extractRowsNode(join(SAMPLES_DIR, file)));

describe.skipIf(!existsSync(SAMPLES_DIR))('chunkCourse', () => {
  it('emits one chunk per structural unit of the syllabus', async () => {
    const course = await parse('2023_データサイエンスと社会１.pdf');
    const chunks = chunkCourse(course, 'ja');
    const byKind = (k: string) => chunks.filter((c) => c.kind === k);

    expect(byKind('course_card')).toHaveLength(1);
    expect(byKind('week')).toHaveLength(course.weeks.length); // 8
    expect(byKind('goal_aspect')).toHaveLength(course.goalAspects.length);
    expect(byKind('grading')).toHaveLength(1);
    expect(byKind('keywords')).toHaveLength(1);
    expect(byKind('week').map((c) => c.weekNo)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('never emits an empty chunk, for any sample', async () => {
    for (const f of [
      '2023_データサイエンスと社会１.pdf',
      '2023_哲学思考.pdf',
      '2023_社会と医療.pdf',
      '2024_デザイン演習.pdf',
      '2026_STEAM総論.pdf',
    ]) {
      const chunks = chunkCourse(await parse(f), 'ja');
      expect(chunks.length).toBeGreaterThan(5);
      for (const c of chunks) {
        expect(c.displayText.trim()).not.toBe('');
        expect(c.text.trim()).not.toBe('');
      }
    }
  });

  it('anchors every chunk to its course and year in the header', async () => {
    const course = await parse('2026_STEAM総論.pdf');
    const chunks = chunkCourse(course, 'ja');
    for (const c of chunks) {
      expect(c.contextHeader).toContain(course.titleJa);
      expect(c.contextHeader).toContain(course.year);
      expect(c.year).toBe(course.year);
      expect(c.courseNo).toBe(course.id);
    }
  });

  it('keeps the header out of the indexed text', async () => {
    // Measured regression guard: embedding the header ranked the correct chunk
    // for グループワーク 14th instead of 1st, because a header repeated across a
    // course clusters its vectors by course rather than by topic.
    const course = await parse('2024_デザイン演習.pdf');
    for (const c of chunkCourse(course, 'ja')) {
      expect(c.text).not.toContain(c.contextHeader);
      expect(c.text).not.toContain('2024年度');
      expect(c.text).not.toContain('—');
    }
  });

  it('gives week chunks their neighbours so progression is recoverable', async () => {
    const course = await parse('2024_デザイン演習.pdf');
    const weeks = chunkCourse(course, 'ja').filter((c) => c.kind === 'week');
    const middle = weeks[2];

    expect(middle.contextHeader).toContain('第3回');
    expect(middle.contextHeader).toContain(`前回: ${course.weeks[1].title}`);
    expect(middle.contextHeader).toContain(`次回: ${course.weeks[3].title}`);
    // The first and last weeks have only one neighbour each.
    expect(weeks[0].contextHeader).not.toContain('前回:');
    expect(weeks[weeks.length - 1].contextHeader).not.toContain('次回:');
  });

  it('repairs wrapped words so they are searchable in the indexed text', async () => {
    const course = await parse('2023_データサイエンスと社会１.pdf');
    const chunks = chunkCourse(course, 'ja');
    const week1 = chunks.find((c) => c.kind === 'week' && c.weekNo === 1);

    // Raw parse splits 情報処理 across a cell wrap; the chunk must not.
    expect(course.weeks[0].content).toContain('情報処\n理');
    expect(week1?.text).toContain('情報処理');
    expect(week1?.displayText).toContain('情報処理');
  });

  it('renders grading percentages as citable prose', async () => {
    const course = await parse('2023_データサイエンスと社会１.pdf');
    const grading = chunkCourse(course, 'ja').find((c) => c.kind === 'grading');
    expect(grading?.displayText).toContain('演習 70%');
  });

  it('carries keywords and 関連科目 into one chunk', async () => {
    const course = await parse('2024_デザイン演習.pdf');
    const kw = chunkCourse(course, 'ja').find((c) => c.kind === 'keywords');
    expect(kw?.displayText).toContain('デザイン思考');
    expect(kw?.displayText).toContain('キーワード:');
  });

  it('splits a long overview instead of embedding it whole', async () => {
    const course = await parse('2024_デザイン演習.pdf');
    const overview = chunkCourse(course, 'ja').filter((c) => c.kind === 'overview');
    expect(overview.length).toBeGreaterThanOrEqual(1);
    for (const c of overview) expect(c.displayText.length).toBeLessThanOrEqual(600);
  });

  it('tags chunks with the edition they came from', async () => {
    const course = await parse('2026_STEAM総論.pdf');
    expect(chunkCourse(course, 'en').every((c) => c.edition === 'en' && c.lang === 'en')).toBe(true);
    expect(chunkCourse(course, 'ja').every((c) => c.edition === 'ja')).toBe(true);
  });
});
