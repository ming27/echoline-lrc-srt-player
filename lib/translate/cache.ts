import type { SourceLang, TargetLang, TranslationResponse } from "./lang";

const STORAGE_KEY = "echoline_web_translate_cache_v1";
const MAX_ENTRIES = 2000;

interface StoredEntry {
  value: TranslationResponse;
  updatedAt: number;
}

type CacheRecord = Record<string, StoredEntry>;

let memoryCache: Map<string, StoredEntry> | null = null;

function buildKey(sourceLang: SourceLang, targetLang: TargetLang, text: string): string {
  return `${sourceLang}:${targetLang}:${text.trim().toLowerCase()}`;
}

function hydrateCache(): Map<string, StoredEntry> {
  if (memoryCache) return memoryCache;
  const map = new Map<string, StoredEntry>();
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CacheRecord;
        if (parsed && typeof parsed === "object") {
          const entries = Object.entries(parsed).sort(
            (a, b) => (a[1]?.updatedAt ?? 0) - (b[1]?.updatedAt ?? 0)
          );
          for (const [k, v] of entries) {
            if (v && v.value && typeof v.value.translation === "string") {
              map.set(k, v);
            }
          }
        }
      }
    } catch {
      // Ignore corrupt storage or private-mode restrictions
    }
  }
  memoryCache = map;
  return map;
}

function persistCache(map: Map<string, StoredEntry>): void {
  if (typeof window === "undefined") return;
  try {
    // Enforce LRU cap (Map iterates in insertion order)
    while (map.size > MAX_ENTRIES) {
      const oldestKey = map.keys().next().value;
      if (!oldestKey) break;
      map.delete(oldestKey);
    }
    const obj: CacheRecord = {};
    for (const [k, v] of map.entries()) {
      obj[k] = v;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Quota exceeded -> evict oldest half and retry once
    try {
      const half = Math.floor(map.size / 2);
      let removed = 0;
      for (const k of map.keys()) {
        if (removed >= half) break;
        map.delete(k);
        removed += 1;
      }
      const obj: CacheRecord = {};
      for (const [k, v] of map.entries()) {
        obj[k] = v;
      }
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // Give up silently; in-memory cache still works
    }
  }
}

export function getCachedTranslation(
  sourceLang: SourceLang,
  targetLang: TargetLang,
  text: string
): TranslationResponse | null {
  const map = hydrateCache();
  const key = buildKey(sourceLang, targetLang, text);
  const hit = map.get(key);
  if (!hit) return null;

  // Refresh LRU recency in memory
  hit.updatedAt = Date.now();
  map.delete(key);
  map.set(key, hit);
  return { ...hit.value, cached: true };
}

export function setCachedTranslation(
  sourceLang: SourceLang,
  targetLang: TargetLang,
  text: string,
  value: TranslationResponse
): void {
  const map = hydrateCache();
  const key = buildKey(sourceLang, targetLang, text);
  map.delete(key);
  map.set(key, {
    value: { ...value, cached: true },
    updatedAt: Date.now()
  });
  persistCache(map);
}
