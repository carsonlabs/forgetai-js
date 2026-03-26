import type { MemoryEntry, Vector, EmbedFunction, SerializedEntry } from './types.js';
import { cosineSimilarity } from './similarity.js';
import { generateId, now } from './utils.js';

/**
 * Internal storage engine for memories.
 * Handles CRUD, similarity search, and eviction.
 */
export class MemoryStore {
  private entries: Map<string, MemoryEntry> = new Map();
  private embed: EmbedFunction;

  constructor(embed: EmbedFunction) {
    this.embed = embed;
  }

  /** Number of stored memories. */
  get size(): number {
    return this.entries.size;
  }

  /**
   * Add a new memory to the store.
   */
  async add(
    text: string,
    importance: number,
    expiresAt: number,
    meta?: Record<string, unknown>
  ): Promise<MemoryEntry> {
    const vector = await this.embed(text);
    const timestamp = now();

    const entry: MemoryEntry = {
      id: generateId(),
      text,
      vector,
      importance,
      createdAt: timestamp,
      expiresAt,
      lastAccessed: timestamp,
      accessCount: 0,
      meta,
    };

    this.entries.set(entry.id, entry);
    return entry;
  }

  /**
   * Find the most similar memory to the query.
   * Returns null if nothing meets the threshold.
   */
  async findBest(
    query: string,
    threshold: number
  ): Promise<{ entry: MemoryEntry; similarity: number } | null> {
    const queryVector = await this.embed(query);
    let bestEntry: MemoryEntry | null = null;
    let bestScore = -1;

    const timestamp = now();

    for (const entry of this.entries.values()) {
      // Skip expired entries
      if (entry.expiresAt <= timestamp) continue;

      const score = cosineSimilarity(queryVector, entry.vector);
      if (score > bestScore) {
        bestScore = score;
        bestEntry = entry;
      }
    }

    if (bestEntry && bestScore >= threshold) {
      // Update access tracking
      bestEntry.lastAccessed = now();
      bestEntry.accessCount++;
      return { entry: bestEntry, similarity: bestScore };
    }

    return null;
  }

  /**
   * Find all memories similar to the query text (for fuzzy forget).
   * Returns entries with similarity >= threshold.
   */
  async findSimilar(
    query: string,
    threshold: number
  ): Promise<{ entry: MemoryEntry; similarity: number }[]> {
    const queryVector = await this.embed(query);
    const results: { entry: MemoryEntry; similarity: number }[] = [];

    for (const entry of this.entries.values()) {
      const score = cosineSimilarity(queryVector, entry.vector);
      if (score >= threshold) {
        results.push({ entry, similarity: score });
      }
    }

    return results.sort((a, b) => b.similarity - a.similarity);
  }

  /**
   * Remove a memory by ID.
   */
  remove(id: string): boolean {
    return this.entries.delete(id);
  }

  /**
   * Remove all expired entries.
   * Returns count of removed entries.
   */
  removeExpired(): number {
    const timestamp = now();
    let removed = 0;

    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= timestamp) {
        this.entries.delete(id);
        removed++;
      }
    }

    return removed;
  }

  /**
   * Apply importance decay to all entries.
   * Returns count of entries removed due to falling below minImportance.
   */
  applyDecay(decayRate: number, minImportance: number = 0.01): number {
    let removed = 0;

    for (const [id, entry] of this.entries) {
      entry.importance *= decayRate;
      if (entry.importance < minImportance) {
        this.entries.delete(id);
        removed++;
      }
    }

    return removed;
  }

  /**
   * Evict lowest-importance entries until size <= maxSize.
   * Returns count of evicted entries.
   */
  evictToSize(maxSize: number): number {
    if (this.entries.size <= maxSize) return 0;

    // Sort by importance ascending (lowest first)
    const sorted = [...this.entries.entries()].sort(
      (a, b) => a[1].importance - b[1].importance
    );

    const toRemove = this.entries.size - maxSize;
    let removed = 0;

    for (let i = 0; i < toRemove && i < sorted.length; i++) {
      this.entries.delete(sorted[i][0]);
      removed++;
    }

    return removed;
  }

  /**
   * Get all entries (for inspect/expiring).
   */
  all(): MemoryEntry[] {
    return [...this.entries.values()];
  }

  /**
   * Get entries expiring within the given window (ms from now).
   */
  expiringSoon(windowMs: number): MemoryEntry[] {
    const timestamp = now();
    const deadline = timestamp + windowMs;

    return this.all()
      .filter((e) => e.expiresAt > timestamp && e.expiresAt <= deadline)
      .sort((a, b) => a.expiresAt - b.expiresAt);
  }

  /**
   * Export all entries as serializable objects.
   */
  exportEntries(): SerializedEntry[] {
    return this.all().map((e) => ({
      id: e.id,
      text: e.text,
      vector: [...e.vector.entries()],
      importance: e.importance,
      createdAt: e.createdAt,
      expiresAt: e.expiresAt,
      lastAccessed: e.lastAccessed,
      accessCount: e.accessCount,
      meta: e.meta,
    }));
  }

  /**
   * Import entries from serialized data.
   */
  importEntries(entries: SerializedEntry[]): void {
    for (const se of entries) {
      const entry: MemoryEntry = {
        id: se.id,
        text: se.text,
        vector: new Map(se.vector),
        importance: se.importance,
        createdAt: se.createdAt,
        expiresAt: se.expiresAt,
        lastAccessed: se.lastAccessed,
        accessCount: se.accessCount,
        meta: se.meta,
      };
      this.entries.set(entry.id, entry);
    }
  }

  /**
   * Clear all entries.
   */
  clear(): void {
    this.entries.clear();
  }
}
