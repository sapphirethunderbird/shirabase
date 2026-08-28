import { describe, it, expect, beforeAll } from 'vitest';
import {
  embedPassages,
  embedQuery,
  cosine,
  toPgVector,
  warmUp,
  EMBEDDING_DIM,
  EMBEDDING_MODEL_ID,
} from './embed';

// Runs the real model. The weights are cached under node_modules/.cache after
// the first run (~120MB download once); set RAG_SKIP_EMBED_TESTS=1 to skip
// where that download is not acceptable.
const skip = process.env.RAG_SKIP_EMBED_TESTS === '1';

describe.skipIf(skip)('embeddings', () => {
  beforeAll(async () => {
    await warmUp();
  }, 300_000);

  it('returns normalized vectors of the declared dimension', async () => {
    const [v] = await embedPassages(['グループワークで課題に取り組む']);
    expect(v).toHaveLength(EMBEDDING_DIM);
    expect(cosine(v, v)).toBeCloseTo(1, 5);
  });

  it('applies the E5 asymmetric prefixes', async () => {
    // query: and passage: must produce different vectors for the same text —
    // if they match, the prefixes were dropped and retrieval quality silently
    // degrades with no other symptom.
    const [asPassage] = await embedPassages(['teamwork']);
    const asQuery = await embedQuery('teamwork');
    expect(cosine(asPassage, asQuery)).toBeLessThan(0.999);
  });

  it('retrieves across languages — the reason the model was chosen', async () => {
    const docs = await embedPassages([
      '授業時間の約50%がグループワークで、チームで課題に取り組む',
      '成績の80%がレポートで評価される',
      '微分積分学の基礎を学ぶ',
    ]);
    const best = async (q: string) => {
      const qv = await embedQuery(q);
      const sims = docs.map((d) => cosine(qv, d));
      return sims.indexOf(Math.max(...sims));
    };

    // English query, Japanese documents.
    expect(await best('teamwork')).toBe(0);
    expect(await best('group work with classmates')).toBe(0);
    expect(await best('report writing')).toBe(1);
    expect(await best('calculus')).toBe(2);
    // And the same query in Japanese picks the same document.
    expect(await best('グループワーク')).toBe(0);
  });

  it('handles an empty batch without invoking the model', async () => {
    expect(await embedPassages([])).toEqual([]);
  });

  it('formats vectors for pgvector', () => {
    expect(toPgVector(new Float32Array([1, -0.5, 0]))).toBe('[1,-0.5,0]');
  });

  it('stamps the quantization into the model id so a mismatch is detectable', () => {
    expect(EMBEDDING_MODEL_ID).toBe('Xenova/multilingual-e5-small@q8');
  });
});
