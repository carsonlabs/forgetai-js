import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { Memory } from './memory.js';
import { parseTTL, formatAge } from './utils.js';
import { ngramEmbed, cosineSimilarity } from './similarity.js';
import type { EmbedFunction, Vector } from './types.js';

// ---------- Utility tests ----------

describe('parseTTL', () => {
  it('parses minutes', () => {
    expect(parseTTL('30m')).toBe(30 * 60 * 1000);
  });

  it('parses hours', () => {
    expect(parseTTL('24h')).toBe(24 * 60 * 60 * 1000);
  });

  it('parses days', () => {
    expect(parseTTL('7d')).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('parses weeks', () => {
    expect(parseTTL('1w')).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('parses seconds', () => {
    expect(parseTTL('90s')).toBe(90 * 1000);
  });

  it('throws on invalid format', () => {
    expect(() => parseTTL('abc')).toThrow('Invalid TTL format');
    expect(() => parseTTL('')).toThrow('Invalid TTL format');
  });
});

describe('formatAge', () => {
  it('formats seconds', () => {
    expect(formatAge(5000)).toBe('5s');
  });

  it('formats minutes', () => {
    expect(formatAge(120_000)).toBe('2m');
  });

  it('formats hours', () => {
    expect(formatAge(7_200_000)).toBe('2h');
  });

  it('formats days with hours', () => {
    expect(formatAge(90_000_000)).toBe('1d 1h');
  });
});

// ---------- Similarity tests ----------

describe('similarity', () => {
  it('returns high similarity for identical text', () => {
    const a = ngramEmbed('user prefers dark mode');
    const b = ngramEmbed('user prefers dark mode');
    expect(cosineSimilarity(a, b)).toBeCloseTo(1, 5);
  });

  it('returns high similarity for similar text', () => {
    const a = ngramEmbed('user prefers dark mode');
    const b = ngramEmbed('user likes dark theme');
    const score = cosineSimilarity(a, b);
    expect(score).toBeGreaterThan(0.3);
  });

  it('returns low similarity for unrelated text', () => {
    const a = ngramEmbed('user prefers dark mode');
    const b = ngramEmbed('the weather is sunny today');
    const score = cosineSimilarity(a, b);
    expect(score).toBeLessThan(0.4);
  });

  it('returns 0 for empty text vs non-empty', () => {
    const a = ngramEmbed('');
    const b = ngramEmbed('hello world');
    expect(cosineSimilarity(a, b)).toBe(0);
  });
});

// ---------- Memory class tests ----------

describe('Memory', () => {
  let mem: Memory;

  beforeEach(() => {
    mem = new Memory({
      ttl: '7d',
      maxSize: 100,
      decayRate: 0.95,
      threshold: 0.5, // lower threshold for testing
    });
  });

  describe('remember + recall', () => {
    it('remembers and recalls an exact match', async () => {
      await mem.remember('user prefers dark mode', { importance: 0.9 });
      const result = await mem.recall('user prefers dark mode');

      expect(result).not.toBeNull();
      expect(result!.text).toBe('user prefers dark mode');
      expect(result!.similarity).toBe(1);
      expect(result!.importance).toBe(0.9);
    });

    it('recalls by similarity (similar but not identical)', async () => {
      await mem.remember('the user prefers using dark mode theme settings', { importance: 0.9 });
      const result = await mem.recall('user dark mode theme preference');

      expect(result).not.toBeNull();
      expect(result!.text).toContain('dark mode');
      expect(result!.similarity).toBeGreaterThan(0.3);
    });

    it('returns null when nothing matches threshold', async () => {
      await mem.remember('user prefers dark mode', { importance: 0.9 });
      // Use a very high threshold
      const result = await mem.recall('the stock market crashed', {
        threshold: 0.99,
      });

      expect(result).toBeNull();
    });

    it('returns the most similar memory when multiple exist', async () => {
      await mem.remember('user prefers dark mode', { importance: 0.9 });
      await mem.remember('user likes cats', { importance: 0.8 });
      await mem.remember('user hates spam', { importance: 0.7 });

      const result = await mem.recall('dark mode theme preference');
      expect(result).not.toBeNull();
      expect(result!.text).toBe('user prefers dark mode');
    });

    it('tracks access count', async () => {
      await mem.remember('user prefers dark mode', { importance: 0.9 });

      await mem.recall('user prefers dark mode');
      await mem.recall('user prefers dark mode');
      const result = await mem.recall('user prefers dark mode');

      expect(result).not.toBeNull();
      expect(result!.accessCount).toBe(3);
    });
  });

  describe('recallMany', () => {
    it('returns multiple results sorted by similarity', async () => {
      await mem.remember('user prefers dark mode', { importance: 0.9 });
      await mem.remember('user uses dark theme always', { importance: 0.7 });
      await mem.remember('user hates bright screens', { importance: 0.5 });

      const results = await mem.recallMany('dark mode', {
        threshold: 0.3,
        limit: 5,
      });

      expect(results.length).toBeGreaterThanOrEqual(1);
      // Should be sorted by similarity descending
      for (let i = 1; i < results.length; i++) {
        expect(results[i - 1].similarity).toBeGreaterThanOrEqual(
          results[i].similarity
        );
      }
    });
  });

  describe('TTL expiry', () => {
    it('memory disappears after TTL', async () => {
      // Use a very short TTL
      const shortMem = new Memory({ ttl: '1s', threshold: 0.5 });
      await shortMem.remember('temporary thought');

      // Should exist immediately
      const before = await shortMem.recall('temporary thought');
      expect(before).not.toBeNull();

      // Wait for expiry
      await new Promise((resolve) => setTimeout(resolve, 1100));

      const after = await shortMem.recall('temporary thought');
      expect(after).toBeNull();
    }, 3000);

    it('custom TTL per memory overrides default', async () => {
      await mem.remember('short-lived', { ttl: '1s' });
      await mem.remember('long-lived', { ttl: '1d' });

      // Wait for the short one to expire
      await new Promise((resolve) => setTimeout(resolve, 1100));

      const shortResult = await mem.recall('short-lived');
      const longResult = await mem.recall('long-lived');

      expect(shortResult).toBeNull();
      expect(longResult).not.toBeNull();
    }, 3000);
  });

  describe('forget (fuzzy removal)', () => {
    it('removes memories matching the query', async () => {
      await mem.remember('user asked about crypto once', { importance: 0.3 });
      await mem.remember('user prefers dark mode', { importance: 0.9 });

      const removed = await mem.forget('user asked about crypto', { threshold: 0.3 });
      expect(removed).toBeGreaterThanOrEqual(1);

      const result = await mem.recall('crypto');
      expect(result).toBeNull();

      // Dark mode should still be there
      const darkMode = await mem.recall('user prefers dark mode');
      expect(darkMode).not.toBeNull();
    });
  });

  describe('importance decay', () => {
    it('importance decreases after prune', async () => {
      await mem.remember('test memory', { importance: 0.8 });

      const before = mem.inspect();
      expect(before[0].importance).toBe(0.8);

      mem.prune();

      const after = mem.inspect();
      expect(after[0].importance).toBe(0.76); // 0.8 * 0.95 = 0.76
    });

    it('multiple prunes compound decay', async () => {
      await mem.remember('test memory', { importance: 1.0 });

      mem.prune();
      mem.prune();
      mem.prune();

      const result = mem.inspect();
      // 1.0 * 0.95^3 = 0.857375, rounded to 0.857
      expect(result[0].importance).toBeCloseTo(0.857, 2);
    });

    it('very low importance memories get auto-pruned', async () => {
      await mem.remember('fading memory', { importance: 0.02 });

      // After enough decay cycles, it should disappear
      for (let i = 0; i < 50; i++) {
        mem.prune();
      }

      // 0.02 * 0.95^50 ≈ 0.0015 — should be pruned
      expect(mem.size).toBe(0);
    });
  });

  describe('maxSize eviction', () => {
    it('evicts lowest importance when over capacity', async () => {
      const smallMem = new Memory({
        maxSize: 3,
        threshold: 0.5,
      });

      await smallMem.remember('important', { importance: 0.9 });
      await smallMem.remember('medium', { importance: 0.5 });
      await smallMem.remember('low', { importance: 0.2 });

      // This should evict the lowest importance
      await smallMem.remember('new and important', { importance: 0.8 });

      expect(smallMem.size).toBe(3);

      // The low-importance memory should be gone
      const lowResult = await smallMem.recall('low', { threshold: 0.3 });
      expect(lowResult).toBeNull();

      // The important one should remain
      const highResult = await smallMem.recall('important');
      expect(highResult).not.toBeNull();
    });
  });

  describe('export / import round-trip', () => {
    it('preserves memories through export and import', async () => {
      await mem.remember('user prefers dark mode', {
        importance: 0.9,
        meta: { source: 'settings' },
      });
      await mem.remember('user likes cats', { importance: 0.7 });

      const snapshot = mem.export();

      // Verify snapshot structure
      expect(snapshot.version).toBe(1);
      expect(snapshot.entries).toHaveLength(2);
      expect(snapshot.options.ttl).toBe('7d');
      expect(typeof snapshot.exportedAt).toBe('number');

      // Restore
      const restored = Memory.from(snapshot);

      const result = await restored.recall('user prefers dark mode');
      expect(result).not.toBeNull();
      expect(result!.text).toBe('user prefers dark mode');
      expect(result!.importance).toBe(0.9);
      expect(result!.meta).toEqual({ source: 'settings' });

      const catResult = await restored.recall('user likes cats');
      expect(catResult).not.toBeNull();
    });

    it('snapshot is JSON-serializable', async () => {
      await mem.remember('test', { importance: 0.5 });
      const snapshot = mem.export();

      const json = JSON.stringify(snapshot);
      const parsed = JSON.parse(json);
      const restored = Memory.from(parsed);

      const result = await restored.recall('test');
      expect(result).not.toBeNull();
    });
  });

  describe('custom embed function', () => {
    it('uses custom embed when provided', async () => {
      let embedCalled = false;

      const customEmbed: EmbedFunction = (text: string) => {
        embedCalled = true;
        // Simple word-based embedding
        const vec: Vector = new Map();
        for (const word of text.toLowerCase().split(/\s+/)) {
          vec.set(word, (vec.get(word) ?? 0) + 1);
        }
        return vec;
      };

      const customMem = new Memory({
        embed: customEmbed,
        threshold: 0.3,
      });

      await customMem.remember('hello world');
      expect(embedCalled).toBe(true);

      const result = await customMem.recall('hello world');
      expect(result).not.toBeNull();
      expect(result!.similarity).toBe(1);
    });

    it('supports async embed function', async () => {
      const asyncEmbed: EmbedFunction = async (text: string) => {
        // Simulate async embedding (like calling OpenAI)
        await new Promise((r) => setTimeout(r, 10));
        const vec: Vector = new Map();
        for (const word of text.toLowerCase().split(/\s+/)) {
          vec.set(word, (vec.get(word) ?? 0) + 1);
        }
        return vec;
      };

      const asyncMem = new Memory({
        embed: asyncEmbed,
        threshold: 0.3,
      });

      await asyncMem.remember('async embedding works');
      const result = await asyncMem.recall('async embedding works');
      expect(result).not.toBeNull();
    });
  });

  describe('inspect', () => {
    it('returns correct statuses', async () => {
      // Active: high importance, plenty of TTL
      await mem.remember('active memory', { importance: 0.9, ttl: '30d' });

      // Decaying: low importance
      await mem.remember('decaying memory', { importance: 0.3, ttl: '30d' });

      const entries = mem.inspect();
      expect(entries).toHaveLength(2);

      // Sorted by importance descending
      expect(entries[0].text).toBe('active memory');
      expect(entries[0].status).toBe('active');
      expect(entries[0].importance).toBe(0.9);

      expect(entries[1].text).toBe('decaying memory');
      expect(entries[1].status).toBe('decaying');
    });

    it('marks soon-to-expire as expiring', async () => {
      // Create a memory with very short TTL
      await mem.remember('expiring soon', { importance: 0.9, ttl: '2s' });

      // Wait until it's within 10% of default TTL (which is 7d * 0.1 = 16.8h)
      // Since 2s is already way less than 16.8h, it should be 'expiring'
      const entries = mem.inspect();
      const expEntry = entries.find((e) => e.text === 'expiring soon');
      expect(expEntry).toBeDefined();
      expect(expEntry!.status).toBe('expiring');
    });
  });

  describe('expiring', () => {
    it('returns memories expiring within window', async () => {
      await mem.remember('expiring soon', { ttl: '2s', importance: 0.9 });
      await mem.remember('not expiring', { ttl: '30d', importance: 0.9 });

      const expiring = mem.expiring('1h');
      expect(expiring).toHaveLength(1);
      expect(expiring[0].text).toBe('expiring soon');
    });
  });

  describe('metadata', () => {
    it('stores and retrieves metadata', async () => {
      await mem.remember('user clicked buy button', {
        importance: 0.8,
        meta: { page: '/checkout', timestamp: 123456 },
      });

      const result = await mem.recall('user clicked buy button');
      expect(result).not.toBeNull();
      expect(result!.meta).toEqual({ page: '/checkout', timestamp: 123456 });
    });
  });

  describe('size and clear', () => {
    it('reports correct size', async () => {
      expect(mem.size).toBe(0);
      await mem.remember('one');
      await mem.remember('two');
      expect(mem.size).toBe(2);
    });

    it('clears all memories', async () => {
      await mem.remember('one');
      await mem.remember('two');
      mem.clear();
      expect(mem.size).toBe(0);
    });
  });

  describe('validation', () => {
    it('throws on invalid decayRate', () => {
      expect(() => new Memory({ decayRate: 1.5 })).toThrow('decayRate');
      expect(() => new Memory({ decayRate: -0.1 })).toThrow('decayRate');
    });

    it('throws on invalid threshold', () => {
      expect(() => new Memory({ threshold: 2 })).toThrow('threshold');
    });

    it('throws on invalid maxSize', () => {
      expect(() => new Memory({ maxSize: 0 })).toThrow('maxSize');
    });

    it('throws on invalid TTL', () => {
      expect(() => new Memory({ ttl: 'invalid' })).toThrow('Invalid TTL');
    });
  });
});
