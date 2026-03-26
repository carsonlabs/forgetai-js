/**
 * A numeric vector — sparse or dense representation of text.
 */
export type Vector = Map<string, number>;

/**
 * Function that converts text into a numeric vector.
 * Built-in uses character n-grams. Supply your own for production
 * embeddings (OpenAI, Cohere, etc.).
 */
export type EmbedFunction = (text: string) => Vector | Promise<Vector>;

/**
 * Options when creating a new Memory store.
 */
export interface MemoryOptions {
  /** Default time-to-live for memories. e.g. '7d', '24h', '30m'. Default: '7d' */
  ttl?: string;
  /** Maximum number of memories before lowest-importance eviction. Default: 1000 */
  maxSize?: number;
  /** Importance multiplier applied each prune cycle. 0-1. Default: 0.95 */
  decayRate?: number;
  /** Minimum similarity score (0-1) for recall to return a result. Default: 0.85 */
  threshold?: number;
  /** Custom embedding function. Overrides built-in n-gram vectorizer. */
  embed?: EmbedFunction;
}

/**
 * Options when remembering something.
 */
export interface RememberOptions {
  /** Override default TTL for this memory. e.g. '30d', '1h' */
  ttl?: string;
  /** Importance score 0-1. Higher = harder to forget. Default: 0.5 */
  importance?: number;
  /** Optional metadata to attach. */
  meta?: Record<string, unknown>;
}

/**
 * Internal representation of a stored memory.
 */
export interface MemoryEntry {
  /** Unique identifier. */
  id: string;
  /** The text content of the memory. */
  text: string;
  /** Vectorized representation. */
  vector: Vector;
  /** Importance score, decays over time. 0-1. */
  importance: number;
  /** Unix timestamp (ms) when the memory was created. */
  createdAt: number;
  /** Absolute expiry time in ms. */
  expiresAt: number;
  /** Unix timestamp (ms) of last access via recall(). */
  lastAccessed: number;
  /** Number of times this memory has been recalled. */
  accessCount: number;
  /** Optional metadata. */
  meta?: Record<string, unknown>;
}

/**
 * A recalled memory returned to the caller.
 */
export interface RecallResult {
  /** The text content. */
  text: string;
  /** Cosine similarity to the query (0-1). */
  similarity: number;
  /** Current importance score. */
  importance: number;
  /** Human-readable age string. */
  age: string;
  /** Access count. */
  accessCount: number;
  /** Optional metadata. */
  meta?: Record<string, unknown>;
}

/**
 * Status of a memory in the store.
 */
export type MemoryStatus = 'active' | 'decaying' | 'expiring';

/**
 * A memory entry as returned by inspect().
 */
export interface InspectEntry {
  /** The text content. */
  text: string;
  /** Current importance score. */
  importance: number;
  /** Remaining TTL in ms. */
  ttlRemaining: number;
  /** Human-readable age. */
  age: string;
  /** Status based on importance and TTL. */
  status: MemoryStatus;
  /** Access count. */
  accessCount: number;
  /** Optional metadata. */
  meta?: Record<string, unknown>;
}

/**
 * JSON-serializable snapshot for persistence.
 */
export interface MemorySnapshot {
  version: 1;
  options: {
    ttl: string;
    maxSize: number;
    decayRate: number;
    threshold: number;
  };
  entries: SerializedEntry[];
  exportedAt: number;
}

/**
 * A memory entry serialized for JSON export.
 * Vectors are stored as [key, value][] for JSON compatibility.
 */
export interface SerializedEntry {
  id: string;
  text: string;
  vector: [string, number][];
  importance: number;
  createdAt: number;
  expiresAt: number;
  lastAccessed: number;
  accessCount: number;
  meta?: Record<string, unknown>;
}
