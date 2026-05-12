import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CacheEntry, SessionSummary } from "./types.ts";

const FILE_NAME = "summaries.json";
const EVICT_DAYS = 30;

export class Cache {
  private constructor(
    private readonly dir: string,
    private readonly entries: Map<string, CacheEntry>,
  ) {}

  static async load(dir: string): Promise<Cache> {
    await mkdir(dir, { recursive: true });
    const file = join(dir, FILE_NAME);
    let raw = "{}";
    try {
      raw = await readFile(file, "utf8");
    } catch {
      // missing → empty
    }
    let parsed: Record<string, CacheEntry>;
    try {
      parsed = JSON.parse(raw) as Record<string, CacheEntry>;
    } catch {
      parsed = {};
    }
    const cutoff = Date.now() - EVICT_DAYS * 24 * 60 * 60 * 1000;
    const entries = new Map<string, CacheEntry>();
    for (const [k, v] of Object.entries(parsed)) {
      const storedAt = v?.storedAt ? Date.parse(v.storedAt) : NaN;
      if (Number.isNaN(storedAt) || storedAt < cutoff) continue;
      entries.set(k, v);
    }
    return new Cache(dir, entries);
  }

  get(sessionId: string, lastMessageTimestamp: string): SessionSummary | null {
    const e = this.entries.get(sessionId);
    if (!e) return null;
    if (e.lastMessageTimestamp !== lastMessageTimestamp) return null;
    return e.summary;
  }

  set(sessionId: string, lastMessageTimestamp: string, summary: SessionSummary): void {
    this.entries.set(sessionId, {
      lastMessageTimestamp,
      summary,
      storedAt: new Date().toISOString(),
    });
  }

  // Test helper — write a raw entry with explicit storedAt for eviction tests.
  setRaw(sessionId: string, entry: CacheEntry): void {
    this.entries.set(sessionId, entry);
  }

  async flush(): Promise<void> {
    const obj: Record<string, CacheEntry> = {};
    for (const [k, v] of this.entries) obj[k] = v;
    const file = join(this.dir, FILE_NAME);
    const tmp = `${file}.tmp.${process.pid}`;
    await writeFile(tmp, JSON.stringify(obj, null, 2), "utf8");
    await rename(tmp, file);
  }
}
