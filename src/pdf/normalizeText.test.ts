import { describe, it, expect } from 'vitest';
import { unwrap, normalizeForIndex, garbleRatio, needsOcr } from './normalizeText';

// The wrapped strings below are verbatim from the sample PDFs — they are what
// the parser actually produces today, not hypotheticals.
describe('unwrap', () => {
  it('rejoins a word split by a cell wrap', () => {
    expect(unwrap('コンピュータと情報処\n理。')).toBe('コンピュータと情報処理。');
  });

  it('rejoins mid-clause breaks in 授業の目的と概要', () => {
    const src = '哲学を課題解決のための思考のツールとし\nて活用できるようになることを目指す。';
    expect(unwrap(src)).toBe('哲学を課題解決のための思考のツールとして活用できるようになることを目指す。');
  });

  it('rejoins across a Latin/Japanese boundary without inserting a space', () => {
    expect(unwrap('国際総合科学部におけるSTEAM教\n育の意義について概説')).toBe(
      '国際総合科学部におけるSTEAM教育の意義について概説',
    );
    expect(unwrap('Society5.0社会におけるSTEAM教育の必\n要性、')).toBe(
      'Society5.0社会におけるSTEAM教育の必要性、',
    );
  });

  it('keeps the break after a sentence terminator', () => {
    const src = '哲学の知識を身に着ける。\n思考・判断の観点 哲学的思考ができるようになる。';
    expect(unwrap(src)).toBe(src);
  });

  it('keeps the break before a 観点 row even when the previous line is truncated', () => {
    // 到達目標 rows are frequently cut off mid-word by the column split.
    const src = 'その内容を説明でき\n知識・理解の観点 (2) データサイエンスが';
    expect(unwrap(src)).toBe(src);
  });

  it('keeps the break before a numbered or bulleted item', () => {
    expect(unwrap('その内容を説明でき\n(1) データサイエンス的思考により')).toBe(
      'その内容を説明でき\n(1) データサイエンス的思考により',
    );
    expect(unwrap('理解することができる。\n・様々な創造手法の個々の特性')).toBe(
      '理解することができる。\n・様々な創造手法の個々の特性',
    );
    expect(unwrap('概要の説明\n第3回 グループワーク')).toBe('概要の説明\n第3回 グループワーク');
  });

  it('joins two Latin fragments with a space', () => {
    expect(unwrap('human centred\ndesign')).toBe('human centred design');
  });

  it('preserves blank lines and text with no newlines', () => {
    expect(unwrap('第一段落。\n\n第二段落。')).toBe('第一段落。\n\n第二段落。');
    expect(unwrap('変更なし')).toBe('変更なし');
    expect(unwrap('')).toBe('');
  });

  it('makes wrapped words substring-searchable again', () => {
    // The whole point: this is what pg_trgm and the embedder need.
    expect(unwrap('コンピュータと情報処\n理。')).toContain('情報処理');
    expect('コンピュータと情報処\n理。').not.toContain('情報処理');
  });
});

describe('normalizeForIndex', () => {
  it('folds width variants so 第１回 and 第1回 are one string', () => {
    expect(normalizeForIndex('第１回')).toBe(normalizeForIndex('第1回'));
    expect(normalizeForIndex('ＳＴＥＡＭ')).toBe('STEAM');
  });

  it('unwraps as well as folds, and collapses runs of spaces', () => {
    expect(normalizeForIndex('  情報処\n理　の基礎  ')).toBe('情報処理 の基礎');
  });
});

describe('garble detection', () => {
  it('reports no garble for cleanly decoded Japanese', () => {
    expect(garbleRatio('データサイエンスと社会')).toBe(0);
    expect(needsOcr('データサイエンスと社会')).toBe(false);
  });

  it('flags text dominated by replacement or private-use characters', () => {
    expect(needsOcr('���データ���')).toBe(true);
    expect(garbleRatio('')).toBe(1);
  });

  it('tolerates a single stray character in a long document', () => {
    expect(needsOcr('デ'.repeat(200) + '�')).toBe(false);
  });

  it('ignores whitespace when computing the ratio', () => {
    expect(garbleRatio('  \n  ')).toBe(0);
  });
});

describe('label rows', () => {
  it('keeps the break before a labelled field so values do not fuse', () => {
    const src = 'デザイン演習\n担当教員: 坂口\n単位数: 2';
    expect(unwrap(src)).toBe(src);
    expect(unwrap(src)).not.toContain('坂口単位数');
  });

  it('keeps 授業外学習 separate from the week content it follows', () => {
    const src = 'インサイトの導出方法を実施する。\n授業外学習: 復習する';
    expect(unwrap(src)).toContain('\n授業外学習:');
  });

  it('still joins a wrap that merely contains a colon later in the line', () => {
    expect(unwrap('デザイン手法の説\n明を行った')).toBe('デザイン手法の説明を行った');
  });
});
