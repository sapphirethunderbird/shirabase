import type { Course, Edition } from '../data/types';
import { unwrap, normalizeForIndex } from '../pdf/normalizeText';

/**
 * Structure-aware chunking.
 *
 * The parser already hands us a typed `Course`, so sliding a fixed-size window
 * over flattened text would throw away boundaries we have already paid to find.
 * Instead each chunk is one thing the syllabus itself delimits: a week, a 観点,
 * the grading table.
 *
 * Every chunk carries a context header derived from the parsed fields, so a
 * hit can be cited as 「2024年度 デザイン演習 第1回」 rather than as a floating
 * quotation.
 *
 * The header is deliberately NOT embedded. Contextual retrieval normally
 * prepends context to the embedded text, and that was measured here: with the
 * full header, the query グループワーク ranked the correct chunk 14th; with a
 * shortened header, 3rd; with body only, 1st. `teamwork` went 20th → 6th → 2nd.
 * A syllabus header repeats the course title and term across every chunk of
 * that course, so embedding it clusters vectors by course rather than by
 * topic — it drowns the ~40-character body it is supposed to be qualifying.
 * The header therefore serves display and citation; the body alone is indexed.
 */

export type ChunkKind =
  | 'course_card'
  | 'overview'
  | 'goal_aspect'
  | 'week'
  | 'grading'
  | 'textbooks'
  | 'keywords';

export interface Chunk {
  year: string;
  courseNo: string;
  edition: Edition;
  kind: ChunkKind;
  /** Where in the syllabus this came from, e.g. 授業計画/第7回. */
  sectionPath: string;
  weekNo?: number;
  /** Prefixed to `text` before embedding; shown as the citation label. */
  contextHeader: string;
  /** Header + body, NFKC-folded. This is what gets embedded and trigram-indexed. */
  text: string;
  /** Body only, original width and punctuation. This is what the UI renders. */
  displayText: string;
  lang: Edition;
}

/** Overview chunks longer than this are split on 。 rather than embedded whole. */
const MAX_BODY = 500;

/** `[2026年度 共通教育 前期] STEAM総論 (Introduction to STEAM)` */
function courseLabel(course: Course): string {
  const scope = [course.year && `${course.year}年度`, course.faculty, course.term]
    .filter(Boolean)
    .join(' ');
  const title = course.titleEn && course.titleEn !== course.titleJa
    ? `${course.titleJa} (${course.titleEn})`
    : course.titleJa;
  return scope ? `[${scope}] ${title}` : title;
}

/** Split on 。 into pieces of at most `max` characters, keeping the delimiter. */
function splitSentences(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const parts = text.split(/(?<=。)/);
  const out: string[] = [];
  let buf = '';
  for (const part of parts) {
    if (buf && buf.length + part.length > max) {
      out.push(buf);
      buf = '';
    }
    buf += part;
  }
  if (buf.trim()) out.push(buf);
  return out.filter((s) => s.trim());
}

/** Trim to at most `max` chars, cutting at the last 。 so the card does not end
 *  on a half word — it is the course's node vector, and a dangling fragment is
 *  noise in every similarity comparison it takes part in. */
function summarize(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastStop = cut.lastIndexOf('。');
  return lastStop > max / 3 ? cut.slice(0, lastStop + 1) : cut;
}

export function chunkCourse(course: Course, edition: Edition = course.edition ?? 'ja'): Chunk[] {
  const chunks: Chunk[] = [];
  const label = courseLabel(course);

  const push = (
    kind: ChunkKind,
    sectionPath: string,
    body: string,
    extra: { weekNo?: number; headerSuffix?: string } = {},
  ) => {
    const displayText = unwrap(body).trim();
    if (!displayText) return; // never index an empty section
    const contextHeader = `${label} — ${extra.headerSuffix ?? sectionPath}`;
    chunks.push({
      year: course.year,
      courseNo: course.id,
      edition,
      kind,
      sectionPath,
      weekNo: extra.weekNo,
      contextHeader,
      text: normalizeForIndex(displayText),
      displayText,
      lang: edition,
    });
  };

  // The "what is this course" chunk. Also the node vector for graph edges,
  // which is why it stays a single chunk however long the overview is.
  const card = [
    course.titleJa,
    course.titleEn,
    course.instructor && `担当教員: ${course.instructor}`,
    course.credits ? `単位数: ${course.credits}` : '',
    course.schedule && `曜日時限: ${course.schedule}`,
    course.targetYear && `対象年次: ${course.targetYear}`,
    course.language && `使用言語: ${course.language}`,
    summarize(unwrap(course.overview), 200),
  ]
    .filter(Boolean)
    .join('\n');
  push('course_card', '科目情報', card);

  for (const [i, part] of splitSentences(unwrap(course.overview), MAX_BODY).entries()) {
    push('overview', '授業の目的と概要', part, {
      headerSuffix: i === 0 ? '授業の目的と概要' : `授業の目的と概要 (${i + 1})`,
    });
  }

  // 到達目標, split by 観点 when the parser found them, else as one block.
  if (course.goalAspects.length) {
    for (const g of course.goalAspects) {
      push('goal_aspect', `授業の到達目標/${g.aspect}`, g.text);
    }
  } else {
    push('goal_aspect', '授業の到達目標', course.goals);
  }

  // Weeks carry their neighbours' titles so a mid-course chunk knows what it
  // sits between — this is what lets the composer describe a progression
  // rather than a bag of unrelated weeks.
  for (const [i, w] of course.weeks.entries()) {
    const prev = course.weeks[i - 1];
    const next = course.weeks[i + 1];
    const between = [
      prev && `前回: ${prev.title}`,
      next && `次回: ${next.title}`,
    ].filter(Boolean).join(' / ');
    const body = [w.title, w.content, w.outsideStudy && `授業外学習: ${w.outsideStudy}`, w.note]
      .filter(Boolean)
      .join('\n');
    push('week', `授業計画/第${w.week}回`, body, {
      weekNo: w.week,
      headerSuffix: `授業計画 第${w.week}回${between ? ` (${between})` : ''}`,
    });
  }

  // Percentages are the most citable evidence in the whole document.
  push(
    'grading',
    '成績評価法',
    course.grading.map((g) => `${g.label} ${g.percent}%`).join('、'),
  );

  push(
    'textbooks',
    '教科書・参考書',
    [
      ...course.textbooks.map((t) =>
        [t.kind, t.title, t.author, t.publisher, t.year].filter(Boolean).join(' '),
      ),
      course.textbookNote,
      course.referenceNote,
    ]
      .filter(Boolean)
      .join('\n'),
  );

  push(
    'keywords',
    'キーワード・関連科目',
    [
      course.keywords.length && `キーワード: ${course.keywords.join('、')}`,
      course.related.length && `関連科目: ${course.related.join('、')}`,
      course.sdgs.length && `持続可能な開発目標: ${course.sdgs.join('、')}`,
    ]
      .filter(Boolean)
      .join('\n'),
  );

  return chunks;
}
