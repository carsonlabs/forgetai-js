import type { Vector, EmbedFunction } from './types.js';

/**
 * Default n-gram size for character-level vectorization.
 * 3-grams balance specificity and recall for short text.
 */
const DEFAULT_NGRAM_SIZE = 3;

/**
 * Normalize text for vectorization: lowercase, collapse whitespace, trim.
 */
function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Extract character n-grams from text.
 *
 * For "hello" with n=3: ["hel", "ell", "llo"]
 * Also includes word-level unigrams for better semantic signal on short text.
 */
function extractNgrams(text: string, n: number = DEFAULT_NGRAM_SIZE): string[] {
  const normalized = normalize(text);
  const ngrams: string[] = [];

  // Character n-grams
  for (let i = 0; i <= normalized.length - n; i++) {
    ngrams.push(normalized.slice(i, i + n));
  }

  // Word unigrams (boost semantic matching for short queries)
  const words = normalized.split(' ').filter((w) => w.length >= 2);
  for (const word of words) {
    ngrams.push(`w:${word}`);
  }

  return ngrams;
}

/**
 * Convert text to a sparse TF vector using character n-grams + word unigrams.
 * This is the default embed function — zero dependencies.
 */
export function ngramEmbed(text: string): Vector {
  const ngrams = extractNgrams(text);
  const vector: Vector = new Map();

  for (const gram of ngrams) {
    vector.set(gram, (vector.get(gram) ?? 0) + 1);
  }

  return vector;
}

/**
 * Compute cosine similarity between two sparse vectors.
 * Returns a value between 0 and 1.
 */
export function cosineSimilarity(a: Vector, b: Vector): number {
  // Iterate over the smaller map for efficiency
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (const [key, valA] of smaller) {
    const valB = larger.get(key);
    if (valB !== undefined) {
      dotProduct += valA * valB;
    }
    normA += valA * valA;
  }

  // Add remaining terms from smaller that we already counted,
  // plus all terms from larger for its norm
  for (const [, valB] of larger) {
    normB += valB * valB;
  }

  // We already accumulated normA from smaller; add remaining from smaller is done.
  // Actually we need normA from ALL of a, normB from ALL of b.
  // Let's recalculate correctly:
  normA = 0;
  for (const [, val] of a) {
    normA += val * val;
  }
  normB = 0;
  for (const [, val] of b) {
    normB += val * val;
  }

  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  if (denominator === 0) return 0;

  return dotProduct / denominator;
}

/**
 * Create the default embed function.
 */
export function createDefaultEmbed(): EmbedFunction {
  return (text: string) => ngramEmbed(text);
}
