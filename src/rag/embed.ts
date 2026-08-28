import { pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

/**
 * Embeddings, run locally on both sides.
 *
 * Documents are embedded offline (Node, batch) and queries in the user's
 * browser, so nothing has to be hosted and no per-query cost is incurred. That
 * only works because both sides load *these exact weights at this exact
 * quantization* — vectors from two different models sit in unrelated spaces and
 * comparing them fails silently, returning plausible nonsense rather than an
 * error. Hence a single module, imported by both, with the identifiers below
 * treated as part of the storage format.
 */

export const EMBEDDING_MODEL = 'Xenova/multilingual-e5-small';
export const EMBEDDING_DTYPE = 'q8';
export const EMBEDDING_DIM = 384;

/** Stamped on every stored row. A mismatch must invalidate the index, so it
 *  carries the quantization too — q8 and fp32 weights do not agree closely
 *  enough to be mixed. */
export const EMBEDDING_MODEL_ID = `${EMBEDDING_MODEL}@${EMBEDDING_DTYPE}`;

/**
 * E5 is an asymmetric model: it was trained with these prefixes and expects
 * them at inference. Omitting them costs a large amount of retrieval quality
 * and reports no error at all, which is why they are applied here rather than
 * left to each caller.
 */
const PASSAGE_PREFIX = 'passage: ';
const QUERY_PREFIX = 'query: ';

let pipe: Promise<FeatureExtractionPipeline> | null = null;

function extractor(): Promise<FeatureExtractionPipeline> {
  pipe ??= pipeline('feature-extraction', EMBEDDING_MODEL, { dtype: EMBEDDING_DTYPE });
  return pipe;
}

/** Load the weights ahead of first use, e.g. behind a progress indicator. */
export async function warmUp(): Promise<void> {
  await extractor();
}

async function embed(texts: string[]): Promise<Float32Array[]> {
  if (!texts.length) return [];
  const out = await (await extractor())(texts, { pooling: 'mean', normalize: true });
  const [rows, dim] = out.dims as [number, number];
  if (dim !== EMBEDDING_DIM) {
    throw new Error(`expected ${EMBEDDING_DIM}-dim embeddings, model returned ${dim}`);
  }
  const flat = out.data as Float32Array;
  return Array.from({ length: rows }, (_, i) => flat.slice(i * dim, (i + 1) * dim));
}

/** Embed documents for storage. Batch these — the per-call overhead dominates. */
export function embedPassages(texts: string[]): Promise<Float32Array[]> {
  return embed(texts.map((t) => PASSAGE_PREFIX + t));
}

/** Embed one search query. */
export async function embedQuery(text: string): Promise<Float32Array> {
  const [v] = await embed([QUERY_PREFIX + text]);
  return v;
}

/** Cosine similarity. Vectors are normalized on the way out of the model, so
 *  this is just a dot product. */
export function cosine(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

/** pgvector's text input format. */
export function toPgVector(v: Float32Array): string {
  return `[${Array.from(v).join(',')}]`;
}
