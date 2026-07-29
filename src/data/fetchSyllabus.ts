import type { Course, Edition } from './types';
import { extractRows } from '../pdf/extractText';
import { parseSyllabus } from '../pdf/parseSyllabus';

/** Same-origin path that hops to the 修学支援システム PDF endpoint, because the
 *  upstream sends no CORS headers. Served by the Vite proxy in dev
 *  (see vite.config.ts) and by api/syllabus-pdf.ts on a deployed build. */
const PROXY_PATH = '/api/syllabus-pdf';

export type LookupError = 'invalid' | 'notFound' | 'noSyllabus' | 'unavailable';

export class SyllabusLookupError extends Error {
  constructor(readonly reason: LookupError) {
    super(reason);
    this.name = 'SyllabusLookupError';
  }
}

export const isValidYear = (year: string) => /^\d{4}$/.test(year.trim());
export const isValidCode = (code: string) => /^\d{10}$/.test(code.trim());

/** Every PDF starts with the bytes `%PDF`. Guards against hosts that serve
 *  HTML under a permissive content type. */
const isPdf = (buf: ArrayBuffer) =>
  buf.byteLength >= 4 &&
  String.fromCharCode(...new Uint8Array(buf, 0, 4)) === '%PDF';

const other = (edition: Edition): Edition => (edition === 'ja' ? 'en' : 'ja');

/** Build the proxied URL for one syllabus PDF. The upstream's Sid parameter
 *  turns out to be optional — year + course code is enough. `je_cd` selects the
 *  language edition; both use the same Japanese template labels, so only the
 *  instructor-authored content differs. */
export function syllabusUrl(year: string, code: string, edition: Edition = 'ja'): string {
  const je = edition === 'en' ? '2' : '1';
  const detail = `/portal/Public/SyllabusV2/DetailMain.aspx?Pdf=1&lct_year=${year}&lct_cd=${code}&je_cd=${je}`;
  const params = new URLSearchParams({
    PageH: '297',
    PageW: '210',
    PaperH: '450',
    PaperW: '300',
    Margin: '25',
    TextSize: '',
    Url: detail,
  });
  return `${PROXY_PATH}?${params.toString()}`;
}

/** The upstream answers HTTP 200 with a PDF in every case, so the two failure
 *  modes have to be told apart by the text inside the stub it sends back. */
const NO_COURSE = '入学時に配布された冊子シラバスを参照してください';
const NO_EDITION = 'シラバスデータは登録されていません';

/** Thrown by fetchEdition when the course exists but has no syllabus in the
 *  requested language — the signal fetchSyllabus retries on. */
class MissingEditionError extends Error {}

/**
 * Fetch and parse one language edition of a syllabus.
 *
 * Three upstream responses, all HTTP 200 `application/pdf`:
 *   ~8.8 KB stub 「入学時に配布された冊子シラバスを参照してください」 — no such course code
 *   ~18 KB stub 「シラバスデータは登録されていません。」 — course exists, not in this language
 *   60–380 KB — the real syllabus
 */
async function fetchEdition(year: string, code: string, edition: Edition): Promise<Course> {
  let buf: ArrayBuffer;
  try {
    const res = await fetch(syllabusUrl(year, code, edition));
    // Every status failure lands on `unavailable`: the upstream never 404s for a
    // missing course (it sends a stub instead), so a bad status really is the
    // service or the proxy being broken.
    if (!res.ok) throw new Error(String(res.status));
    // A host with no proxy answers this path with the SPA's index.html at
    // HTTP 200, so "it isn't a PDF" is a delivery problem, not a missing course.
    if (!res.headers.get('content-type')?.includes('application/pdf')) throw new Error('not-pdf');
    buf = await res.arrayBuffer();
    if (!isPdf(buf)) throw new Error('not-pdf');
  } catch {
    throw new SyllabusLookupError('unavailable');
  }

  let course: Course;
  try {
    const rows = await extractRows(buf);
    const text = rows.map((r) => r.text).join('');
    if (text.includes(NO_EDITION)) throw new MissingEditionError();
    if (text.includes(NO_COURSE)) throw new SyllabusLookupError('notFound');
    course = parseSyllabus(rows);
  } catch (err) {
    if (err instanceof MissingEditionError || err instanceof SyllabusLookupError) throw err;
    throw new SyllabusLookupError('notFound');
  }
  // Backstop for a stub whose wording we don't recognise: the parser falls back
  // to a synthetic id when there is no 時間割番号 to read.
  if (course.id !== code || !course.weeks.length) throw new SyllabusLookupError('notFound');
  return { ...course, edition };
}

/**
 * Fetch and parse one syllabus by 年度 + 時間割番号.
 *
 * Most courses are registered in Japanese only, some in English only, a few in
 * both. Tries `preferred` first and falls back to the other edition when that
 * one isn't registered — callers can compare `course.edition` against what they
 * asked for to tell whether a fallback happened.
 */
export async function fetchSyllabus(
  year: string,
  code: string,
  preferred: Edition = 'ja',
): Promise<Course> {
  if (!isValidYear(year) || !isValidCode(code)) throw new SyllabusLookupError('invalid');
  const [y, c] = [year.trim(), code.trim()];

  try {
    return await fetchEdition(y, c, preferred);
  } catch (err) {
    if (!(err instanceof MissingEditionError)) throw err;
  }

  try {
    return await fetchEdition(y, c, other(preferred));
  } catch (err) {
    // Registered in neither language — distinct from a course code that doesn't exist.
    if (err instanceof MissingEditionError) throw new SyllabusLookupError('noSyllabus');
    throw err;
  }
}
