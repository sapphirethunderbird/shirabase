/**
 * Text repair for retrieval. The parser reconstructs rows from positioned
 * glyphs, so text that was wrapped inside a PDF table cell arrives with a hard
 * newline in the middle of a word — `情報処\n理` for 情報処理. Left alone that
 * costs us both legs of hybrid search: the word is not a substring any more
 * (so pg_trgm misses it) and the embedding sees two fragments.
 *
 * Not every newline is an artifact though. In 到達目標 they separate 観点 rows,
 * and in 授業計画 they separate bullets. So `unwrap` removes only the wraps and
 * keeps the structure, using the two signals the text actually carries: what
 * ends the previous line, and what starts the next one.
 *
 * Nothing here runs during parsing — `Row.text` and every parser regex are
 * untouched, so the golden fixtures stay authoritative.
 */

/** Kana + ideographs: the characters Japanese does not put spaces around. */
const JA_CHAR = /[ぁ-ヿ㐀-䶿一-鿿豈-﫿ｦ-ﾟ]/;

/** Ends a clause, so the break after it is real. */
const TERMINATOR = /[。．！？!?：:；;]$/;

/** Starts a new list item or labelled row, so the break before it is real.
 *  The trailing alternative catches `担当教員:` / `授業外学習:` style labels —
 *  without it a field list collapses into compounds like 坂口単位数, which are
 *  words that never existed and would generate false trigram matches. */
const BULLET_START =
  /^(?:[・･•*\-–—]|[（(]?[0-9０-９]{1,2}[)）.．、]|第[0-9０-９一二三四五六七八九十]+[回章節部]|(?:知識・理解|思考・判断|関心・意欲|態度|技能・表現)の観点|[^\s:：]{1,12}[:：]\s)/;

const LATIN = /[A-Za-z0-9]/;

/**
 * Rejoin lines broken by cell wrapping, preserving semantic line breaks.
 *
 * A break is kept when the previous line ends in a terminator or the next line
 * opens a bullet/観点 row. Otherwise it is a wrap: joined with no separator if
 * either side is Japanese, with a space if both sides are Latin.
 */
export function unwrap(text: string): string {
  if (!text.includes('\n')) return text;

  const lines = text.split('\n');
  const out: string[] = [lines[0] ?? ''];

  for (let i = 1; i < lines.length; i++) {
    const last = out.length - 1;
    const prev = out[last].replace(/[ \t]+$/, '');
    const next = lines[i].replace(/^[ \t]+/, '');

    // A blank line is deliberate spacing — never collapse it.
    if (!prev || !next) {
      out.push(lines[i]);
      continue;
    }

    const p = prev[prev.length - 1];
    const n = next[0];
    const join = !TERMINATOR.test(prev) && !BULLET_START.test(next);

    out[last] = prev;
    if (join && (JA_CHAR.test(p) || JA_CHAR.test(n))) out[last] = prev + next;
    else if (join && LATIN.test(p) && LATIN.test(n)) out[last] = `${prev} ${next}`;
    else out.push(next);
  }

  return out.join('\n');
}

/**
 * Canonical form for the embedded/indexed copy: unwrapped, NFKC-folded so
 * `第１回` and `第1回` are one string, with runs of spaces collapsed.
 *
 * Display text keeps its original width and punctuation — only `unwrap` is
 * shared between the two, because a word split by a wrap is wrong either way.
 */
export function normalizeForIndex(text: string): string {
  return unwrap(text)
    .normalize('NFKC')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Replacement char + private-use area: what a font with no ToUnicode map yields. */
const GARBLE = /[�-]/g;

/** Share of characters that decoded to nothing meaningful (0–1). */
export function garbleRatio(text: string): number {
  const chars = text.replace(/\s/g, '');
  if (!chars.length) return 0;
  return (chars.match(GARBLE)?.length ?? 0) / chars.length;
}

/**
 * Whether a document decoded badly enough that indexing it would poison
 * neighbouring results. Such documents are stored but excluded from the index.
 *
 * The threshold is deliberately low: a syllabus is short, so even a little
 * garbage is a large share of it, and a false positive only costs one document
 * while a false negative degrades every retrieval near it.
 */
export function needsOcr(text: string, threshold = 0.02): boolean {
  return garbleRatio(text) > threshold;
}
