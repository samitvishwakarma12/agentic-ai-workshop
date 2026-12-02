import { getCachedPage, setCachedPage, type CachedPage } from "./cache";
import { createLimiter } from "./limiter";
import type { SearchResultItem } from "./types";

const SEARCH_URL = "https://api.search.tinyfish.ai";
const FETCH_URL = "https://api.fetch.tinyfish.ai";

const SEARCH_TIMEOUT_MS = 15_000;
const FETCH_TIMEOUT_MS = 150_000;
const RATE_LIMIT_RETRY_MS = 3_000;

export const tinyfishLimiter = createLimiter(4);

let hasLoggedFirstSearch = false;

export class TinyFishError extends Error {
  status?: number;
  friendlyMessage: string;

  constructor(message: string, friendlyMessage: string, status?: number) {
    super(message);
    this.name = "TinyFishError";
    this.status = status;
    this.friendlyMessage = friendlyMessage;
  }
}

export function mapTinyFishFriendlyError(status?: number): string {
  if (status === 401) return "Your API key looks wrong";
  if (status === 429) return "Too many requests, wait a minute";
  if (status === 402) return "Daily free limit reached";
  return "Couldn't reach TinyFish";
}

function getApiKey(): string {
  const key = process.env.TINYFISH_API_KEY?.trim();
  if (!key) {
    throw new TinyFishError(
      "TINYFISH_API_KEY is missing",
      "Your API key looks wrong",
      401
    );
  }
  return key;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const attempt = async (): Promise<Response> => {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new TinyFishError(
        err instanceof Error ? err.message : "Network error",
        "Couldn't reach TinyFish"
      );
    }
  };

  let res = await attempt();
  if (res.status === 429) {
    console.warn("[TinyFish] 429 rate limit hit, retrying once after 3s...");
    await sleep(RATE_LIMIT_RETRY_MS);
    res = await attempt();
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new TinyFishError(
      `TinyFish HTTP ${res.status}: ${body.slice(0, 200)}`,
      mapTinyFishFriendlyError(res.status),
      res.status
    );
  }

  return res;
}

export interface SearchParams {
  query: string;
  location?: string;
  language?: string;
  after_date?: string;
  include_domains?: string[];
  exclude_domains?: string[];
}

export async function searchTinyFish(
  params: SearchParams
): Promise<SearchResultItem[]> {
  return tinyfishLimiter(async () => {
    const apiKey = getApiKey();
    const qs = new URLSearchParams({
      query: params.query,
      location: params.location ?? "IN",
      language: params.language ?? "en",
    });

    if (params.after_date) {
      qs.set("after_date", params.after_date);
    }
    if (params.include_domains && params.include_domains.length > 0) {
      qs.set("include_domains", params.include_domains.join(","));
    }
    if (params.exclude_domains && params.exclude_domains.length > 0) {
      qs.set("exclude_domains", params.exclude_domains.join(","));
    }

    const res = await fetchWithRetry(
      `${SEARCH_URL}?${qs.toString()}`,
      {
        method: "GET",
        headers: {
          "X-API-Key": apiKey,
        },
      },
      SEARCH_TIMEOUT_MS
    );

    const data = await res.json();
    if (!hasLoggedFirstSearch) {
      hasLoggedFirstSearch = true;
      console.log(
        "[TinyFish Search] Raw first response:",
        JSON.stringify(data, null, 2).slice(0, 2500)
      );
    }

    const results = Array.isArray(data?.results) ? data.results : [];
    return results as SearchResultItem[];
  });
}

export interface FetchBatchResult {
  pages: CachedPage[];
  errors: Array<{ url: string; error: string }>;
}

export async function fetchTinyFish(urls: string[]): Promise<FetchBatchResult> {
  const uniqueUrls = Array.from(new Set(urls.filter(Boolean)));
  const pages: CachedPage[] = [];
  const errors: Array<{ url: string; error: string }> = [];
  const urlsToFetch: string[] = [];

  for (const url of uniqueUrls) {
    const cached = getCachedPage(url);
    if (cached) {
      console.log(`[TinyFish Fetch] Cache hit: ${url} (${cached.text.length} chars)`);
      pages.push(cached);
    } else {
      urlsToFetch.push(url);
    }
  }

  if (urlsToFetch.length === 0) {
    return { pages, errors };
  }

  const batches: string[][] = [];
  for (let i = 0; i < urlsToFetch.length; i += 10) {
    batches.push(urlsToFetch.slice(i, i + 10));
  }

  const batchResults = await Promise.all(
    batches.map((batch) =>
      tinyfishLimiter(async () => {
        const apiKey = getApiKey();
        const res = await fetchWithRetry(
          FETCH_URL,
          {
            method: "POST",
            headers: {
              "X-API-Key": apiKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ urls: batch }),
          },
          FETCH_TIMEOUT_MS
        );

        const data = await res.json();
        const fetchedResults = Array.isArray(data?.results) ? data.results : [];
        const fetchedErrors = Array.isArray(data?.errors) ? data.errors : [];

        return { fetchedResults, fetchedErrors };
      })
    )
  );

  for (const batch of batchResults) {
    for (const item of batch.fetchedResults) {
      const url = String(item?.url ?? item?.final_url ?? "");
      const title = String(item?.title ?? "");
      const text = String(item?.text ?? "");
      if (!url) continue;
      const page: CachedPage = { url, title, text };
      setCachedPage(url, page);
      pages.push(page);
    }
    for (const err of batch.fetchedErrors) {
      const url = String(err?.url ?? "unknown");
      const msg = String(err?.error ?? err?.message ?? "Fetch failed");
      errors.push({ url, error: msg });
    }
  }

  return { pages, errors };
}
