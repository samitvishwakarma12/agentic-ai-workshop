export interface CachedPage {
  url: string;
  title: string;
  text: string;
}

interface CacheEntry {
  data: CachedPage;
  expiresAt: number;
}

const TTL_MS = 30 * 60 * 1000; // 30 minutes
const pageCache = new Map<string, CacheEntry>();

export function getCachedPage(url: string): CachedPage | null {
  const entry = pageCache.get(url);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    pageCache.delete(url);
    return null;
  }
  return entry.data;
}

export function setCachedPage(url: string, data: CachedPage): void {
  pageCache.set(url, {
    data,
    expiresAt: Date.now() + TTL_MS,
  });
}
