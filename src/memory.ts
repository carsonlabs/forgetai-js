import type {
  MemoryOptions,
  RememberOptions,
  RecallResult,
  InspectEntry,
  MemorySnapshot,
  MemoryStatus,
  EmbedFunction,
} from './types.js';
import { MemoryStore } from './store.js';
import { createDefaultEmbed } from './similarity.js';
import { parseTTL, formatAge, now } from './utils.js';

/** Default configuration values. */
const DEFAULTS = {
  ttl: '7d',
  maxSize: 1000,
  decayRate: 0.95,
  threshold: 0.85,
} as const;

/**
 * A memory store where memories decay over time, can be explicitly
 * forgotten, and are retrieved by semantic similarity.
 *
 * Just like human memory.
 *
 * @example
 * ```ts
 * const mem = new Memory({ ttl: '7d', maxSize: 1000 });
 *
 * await mem.remember('user prefers dark mode', { importance: 0.9 });
 * const result = await mem.recall('what theme does the user like?');
 * // { text: 'user prefers dark mode', similarity: 0.92, ... }
 * ```
 */
export class Memory {
  private store: MemoryStore;
  private defaultTTL: string;
  private defaultTTLMs: number;
  private maxSize: number;
  private decayRate: number;
  private threshold: number;
  private embedFn: EmbedFunction;

  constructor(options: MemoryOptions = {}) {
    this.defaultTTL = options.ttl ?? DEFAULTS.ttl;
    this.defaultTTLMs = parseTTL(this.defaultTTL);
    this.maxSize = options.maxSize ?? DEFAULTS.maxSize;
    this.decayRate = options.decayRate ?? DEFAULTS.decayRate;
    this.threshold = options.threshold ?? DEFAULTS.threshold;
    this.embedFn = options.embed ?? createDefaultEmbed();
    this.store = new MemoryStore(this.embedFn);

    // Validate
    if (this.decayRate < 0 || this.decayRate > 1) {
      throw new Error(`decayRate must be between 0 and 1, got ${this.decayRate}`);
    }
    if (this.threshold < 0 || this.threshold > 1) {
      throw new Error(`threshold must be between 0 and 1, got ${this.threshold}`);
    }
    if (this.maxSize < 1) {
      throw new Error(`maxSize must be at least 1, got ${this.maxSize}`);
    }
  }

  /**
   * Store a memory. If the store exceeds maxSize, the least important
   * memory is evicted.
   *
   * @param text - The text to remember.
   * @param options - Optional TTL, importance, and metadata.
   */
  async remember(text: string, options: RememberOptions = {}): Promise<void> {
    const ttlMs = options.ttl ? parseTTL(options.ttl) : this.defaultTTLMs;
    const importance = options.importance ?? 0.5;
    const expiresAt = now() + ttlMs;

    await this.store.add(text, importance, expiresAt, options.meta);

    // Evict if over capacity
    if (this.store.size > this.maxSize) {
      this.store.evictToSize(this.maxSize);
    }
  }

  /**
   * Recall the most relevant memory by semantic similarity.
   *
   * Returns null if no memory meets the similarity threshold.
   *
   * @param query - Natural language query.
   * @param options - Override threshold for this query.
   */
  async recall(
    query: string,
    options?: { threshold?: number }
  ): Promise<RecallResult | null> {
    const threshold = options?.threshold ?? this.threshold;
    const result = await this.store.findBest(query, threshold);

    if (!result) return null;

    const { entry, similarity } = result;
    const age = formatAge(now() - entry.createdAt);

    return {
      text: entry.text,
      similarity: Math.round(similarity * 1000) / 1000,
      importance: Math.round(entry.importance * 1000) / 1000,
      age,
      accessCount: entry.accessCount,
      meta: entry.meta,
    };
  }

  /**
   * Recall multiple relevant memories, sorted by similarity.
   *
   * @param query - Natural language query.
   * @param options - limit and threshold overrides.
   */
  async recallMany(
    query: string,
    options?: { threshold?: number; limit?: number }
  ): Promise<RecallResult[]> {
    const threshold = options?.threshold ?? this.threshold;
    const limit = options?.limit ?? 10;
    const results = await this.store.findSimilar(query, threshold);

    return results.slice(0, limit).map(({ entry, similarity }) => ({
      text: entry.text,
      similarity: Math.round(similarity * 1000) / 1000,
      importance: Math.round(entry.importance * 1000) / 1000,
      age: formatAge(now() - entry.createdAt),
      accessCount: entry.accessCount,
      meta: entry.meta,
    }));
  }

  /**
   * Forget memories matching the query text (fuzzy match).
   * Uses a lower threshold (0.3) for broader matching — forgetting
   * should be aggressive.
   *
   * @param query - Text to match against. Anything similar gets removed.
   * @returns Number of memories forgotten.
   */
  async forget(query: string): Promise<number> {
    // Use a lower threshold for forgetting — be aggressive
    const forgetThreshold = 0.3;
    const matches = await this.store.findSimilar(query, forgetThreshold);

    for (const { entry } of matches) {
      this.store.remove(entry.id);
    }

    return matches.length;
  }

  /**
   * Get memories expiring within the given time window.
   *
   * @param within - Time window, e.g. '24h', '7d'.
   */
  expiring(within: string): InspectEntry[] {
    const windowMs = parseTTL(within);
    const entries = this.store.expiringSoon(windowMs);
    const timestamp = now();

    return entries.map((entry) => ({
      text: entry.text,
      importance: Math.round(entry.importance * 1000) / 1000,
      ttlRemaining: entry.expiresAt - timestamp,
      age: formatAge(timestamp - entry.createdAt),
      status: this.getStatus(entry),
      accessCount: entry.accessCount,
      meta: entry.meta,
    }));
  }

  /**
   * Inspect all memories with their current health status.
   */
  inspect(): InspectEntry[] {
    const timestamp = now();
    const entries = this.store.all();

    return entries
      .filter((e) => e.expiresAt > timestamp) // exclude already expired
      .map((entry) => ({
        text: entry.text,
        importance: Math.round(entry.importance * 1000) / 1000,
        ttlRemaining: entry.expiresAt - timestamp,
        age: formatAge(timestamp - entry.createdAt),
        status: this.getStatus(entry),
        accessCount: entry.accessCount,
        meta: entry.meta,
      }))
      .sort((a, b) => b.importance - a.importance);
  }

  /**
   * Prune the memory store:
   * 1. Remove expired memories.
   * 2. Apply importance decay.
   * 3. Remove memories that decayed below minimum importance.
   *
   * @returns Object with counts of removed entries.
   */
  prune(): { expired: number; decayed: number } {
    const expired = this.store.removeExpired();
    const decayed = this.store.applyDecay(this.decayRate);
    return { expired, decayed };
  }

  /**
   * Export the memory store as a JSON-serializable snapshot.
   */
  export(): MemorySnapshot {
    return {
      version: 1,
      options: {
        ttl: this.defaultTTL,
        maxSize: this.maxSize,
        decayRate: this.decayRate,
        threshold: this.threshold,
      },
      entries: this.store.exportEntries(),
      exportedAt: now(),
    };
  }

  /**
   * Restore a Memory instance from a snapshot.
   * Note: If the original used a custom embed function, you must
   * pass it again in the options.
   */
  static from(snapshot: MemorySnapshot, options?: { embed?: EmbedFunction }): Memory {
    const mem = new Memory({
      ttl: snapshot.options.ttl,
      maxSize: snapshot.options.maxSize,
      decayRate: snapshot.options.decayRate,
      threshold: snapshot.options.threshold,
      embed: options?.embed,
    });

    mem.store.importEntries(snapshot.entries);
    return mem;
  }

  /**
   * Get the number of active (non-expired) memories.
   */
  get size(): number {
    const timestamp = now();
    return this.store.all().filter((e) => e.expiresAt > timestamp).length;
  }

  /**
   * Clear all memories.
   */
  clear(): void {
    this.store.clear();
  }

  /**
   * Determine the status of a memory entry.
   */
  private getStatus(entry: {
    importance: number;
    expiresAt: number;
  }): MemoryStatus {
    const timestamp = now();
    const ttlRemaining = entry.expiresAt - timestamp;
    const totalTTL = this.defaultTTLMs;

    // Expiring: less than 10% of default TTL remaining
    if (ttlRemaining < totalTTL * 0.1) {
      return 'expiring';
    }

    // Decaying: importance has dropped below 50% of max
    if (entry.importance < 0.5) {
      return 'decaying';
    }

    return 'active';
  }
}
