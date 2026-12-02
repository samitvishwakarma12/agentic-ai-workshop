import { NextRequest } from "next/server";
import {
  ALL_CATEGORIES,
  TRUSTED_SOURCES,
  type OpportunityCategory,
  type SourceConfig,
} from "@/config/sources";
import {
  extractOpportunities,
  LlmApiError,
  triageSearchResults,
  understandUser,
} from "@/lib/llm";
import { createLimiter } from "@/lib/limiter";
import { validateAndRank } from "@/lib/ranker";
import { fetchTinyFish, searchTinyFish, TinyFishError } from "@/lib/tinyfish";
import type {
  OpportunityItem,
  RadarRequest,
  RadarSSEEvent,
  SearchResultItem,
  SourceStatus,
} from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const EXCLUDE_OPEN_WEB_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "youtube.com",
  "reddit.com",
  "pinterest.com",
  "quora.com",
  "medium.com",
];

function formatDateIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getDaysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return formatDateIso(d);
}

function slugifyKeyword(keyword: string): string {
  return keyword
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function findSourceForUrl(
  rawUrl: string,
  sources: SourceConfig[]
): SourceConfig | undefined {
  const host = getHostname(rawUrl);
  if (!host) return undefined;
  return sources.find(
    (s) => host === s.domain || host.endsWith(`.${s.domain}`)
  );
}

function dedupeAndCapSearchResults(
  results: SearchResultItem[],
  maxPerDomain = 3
): SearchResultItem[] {
  const seenUrls = new Set<string>();
  const domainCounts = new Map<string, number>();
  const kept: SearchResultItem[] = [];

  for (const r of results) {
    if (!r.url || seenUrls.has(r.url)) continue;
    const host = getHostname(r.url) || r.site_name || "unknown";
    const count = domainCounts.get(host) ?? 0;
    if (count >= maxPerDomain) continue;

    seenUrls.add(r.url);
    domainCounts.set(host, count + 1);
    kept.push(r);
  }

  return kept;
}

export async function POST(req: NextRequest) {
  let body: RadarRequest;
  try {
    body = (await req.json()) as RadarRequest;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON request body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const lookingFor = (body.lookingFor || "").trim();
  const profile = (body.profile || "").trim();
  const requestedCategories = Array.isArray(body.categories)
    ? body.categories.filter((c): c is OpportunityCategory =>
        ALL_CATEGORIES.includes(c)
      )
    : undefined;

  if (!lookingFor && !profile) {
    return new Response(
      JSON.stringify({ error: "Please tell us what you are looking for or about yourself." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: RadarSSEEvent) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
        );
      };

      try {
        const todayIso = formatDateIso(new Date());
        const afterDate = getDaysAgoIso(60);

        // STEP 1 - UNDERSTAND
        send({
          type: "step",
          step: "understand",
          message: "Understanding your profile and goals...",
        });

        const understood = await understandUser(
          lookingFor,
          profile,
          requestedCategories,
          todayIso
        );
        console.log("[Step 1 - Understand]", {
          categories: understood.categories,
          keywords: understood.keywords,
          queries: understood.search_queries,
        });

        send({
          type: "keywords",
          keywords: understood.keywords,
          categories: understood.categories,
        });

        // STEP 2 - GATHER (A: Search + B: Listing URLs)
        send({
          type: "step",
          step: "search",
          message: "Searching trusted sites and live listings...",
        });

        const selectedSources = TRUSTED_SOURCES.filter((s) =>
          understood.categories.includes(s.category)
        );
        const includeDomains = Array.from(
          new Set(selectedSources.map((s) => s.domain))
        );

        const searchPromises: Promise<SearchResultItem[]>[] = [
          ...understood.search_queries.map((q) =>
            searchTinyFish({
              query: q,
              location: "IN",
              language: "en",
              after_date: afterDate,
              include_domains: includeDomains,
            }).catch((err) => {
              if (err instanceof TinyFishError && (err.status === 401 || err.status === 402)) {
                throw err;
              }
              console.warn(`[Step 2A] Search failed for "${q}":`, err);
              return [] as SearchResultItem[];
            })
          ),
          // One open-web search with best query
          searchTinyFish({
            query: understood.search_queries[0] || lookingFor,
            location: "IN",
            language: "en",
            after_date: afterDate,
            exclude_domains: EXCLUDE_OPEN_WEB_DOMAINS,
          }).catch((err) => {
            if (err instanceof TinyFishError && (err.status === 401 || err.status === 402)) {
              throw err;
            }
            console.warn("[Step 2A] Open-web search failed:", err);
            return [] as SearchResultItem[];
          }),
        ];

        // B) Source listing pages + Internshala keyword URLs
        const listingUrls = selectedSources.map((s) => s.url);
        const internshalaKeywordUrls: string[] = [];
        if (understood.categories.includes("Internships")) {
          for (const kw of understood.keywords.slice(0, 2)) {
            const slug = slugifyKeyword(kw);
            if (slug) {
              internshalaKeywordUrls.push(
                `https://internshala.com/internships/${slug}-internship/`
              );
            }
          }
        }

        const rawSearchArrays = await Promise.all(searchPromises);
        const mergedSearch = dedupeAndCapSearchResults(rawSearchArrays.flat(), 3);
        console.log(
          `[Step 2 - Gather] Search returned ${mergedSearch.length} deduped URLs; ${listingUrls.length} listing URLs; ${internshalaKeywordUrls.length} Internshala keyword URLs.`
        );

        // STEP 3 - TRIAGE SEARCH RESULTS
        let triaged: Array<{ url: string; reason: string }> = [];
        try {
          triaged = await triageSearchResults(
            mergedSearch,
            understood.keywords,
            todayIso
          );
          console.log("[Step 3 - Triage] Picked URLs:", triaged);
        } catch (err) {
          console.warn(
            "[Step 3 - Triage] Failed or timed out, falling back to top search URLs:",
            err
          );
          triaged = mergedSearch.slice(0, 6).map((r) => ({
            url: r.url,
            reason: "Fallback top search result",
          }));
        }

        // STEP 4 - FETCH
        send({
          type: "step",
          step: "read",
          message: "Reading opportunity pages...",
        });

        const urlsToFetch = Array.from(
          new Set([
            ...listingUrls,
            ...internshalaKeywordUrls,
            ...triaged.map((t) => t.url),
          ])
        );

        send({
          type: "reading",
          urls: urlsToFetch.map((url) => {
            const src = findSourceForUrl(url, TRUSTED_SOURCES);
            return {
              url,
              label: src ? src.name : getHostname(url) || url,
            };
          }),
        });

        const { pages, errors: fetchErrors } = await fetchTinyFish(urlsToFetch);
        const errorSet = new Set(fetchErrors.map((e) => e.url));
        const internshalaSet = new Set(internshalaKeywordUrls);

        for (const p of pages) {
          console.log(`[Step 4 - Fetch] ${p.url} -> ${p.text.length} chars`);
        }
        for (const err of fetchErrors) {
          if (!internshalaSet.has(err.url)) {
            console.warn(`[Step 4 - Fetch Error] ${err.url}: ${err.error}`);
          }
        }

        // Build initial source status map
        const sourceStatusMap = new Map<string, SourceStatus>();
        for (const s of TRUSTED_SOURCES) {
          const isSelected = selectedSources.some((sel) => sel.name === s.name);
          if (!isSelected) {
            sourceStatusMap.set(s.name, {
              ...s,
              status: "unused",
              opportunitiesFound: 0,
            });
            continue;
          }

          const matchingPage = pages.find((p) => p.url === s.url);
          if (matchingPage) {
            const len = matchingPage.text.length;
            sourceStatusMap.set(s.name, {
              ...s,
              status: len >= 500 ? "ok" : "thin",
              opportunitiesFound: 0,
              chars: len,
            });
          } else if (errorSet.has(s.url)) {
            sourceStatusMap.set(s.name, {
              ...s,
              status: "failed",
              opportunitiesFound: 0,
            });
          } else {
            sourceStatusMap.set(s.name, {
              ...s,
              status: "failed",
              opportunitiesFound: 0,
            });
          }
        }

        send({
          type: "sources",
          sources: Array.from(sourceStatusMap.values()),
        });

        // STEP 5 - EXTRACT AND MATCH (max 4 parallel Gemini calls)
        send({
          type: "step",
          step: "match",
          message: "Extracting open opportunities and matching to your profile...",
        });

        const extractLimiter = createLimiter(2);
        const readablePages = pages.filter((p) => {
          if (internshalaSet.has(p.url) && p.text.length < 500) {
            return false; // ignore thin/failed Internshala keyword URLs
          }
          return p.text.trim().length >= 100;
        });

        const extractedPerPage = await Promise.all(
          readablePages.map((page) =>
            extractLimiter(async () => {
              const matchedSource = findSourceForUrl(page.url, TRUSTED_SOURCES);
              const sourceName = matchedSource
                ? matchedSource.name
                : getHostname(page.url) || "Web";
              try {
                const items = await extractOpportunities({
                  text: page.text,
                  url: page.url,
                  sourceName,
                  todayIso,
                  keywords: understood.keywords,
                  profile: `${lookingFor}\n${profile}`,
                });
                console.log(
                  `[Step 5 - Extract] ${sourceName} (${page.url}) -> ${items.length} items`
                );
                return items.map((item): OpportunityItem => ({
                  ...item,
                  sourceName,
                }));
              } catch (err) {
                console.warn(`[Step 5 - Extract Error] ${page.url}:`, err);
                return [] as OpportunityItem[];
              }
            })
          )
        );

        const allExtracted = extractedPerPage.flat();

        // STEP 6 - VALIDATE AND RANK
        const { opportunities, droppedExpired } = validateAndRank(
          allExtracted,
          todayIso
        );
        console.log(
          `[Step 6 - Rank] Extracted: ${allExtracted.length}, Dropped expired: ${droppedExpired}, Final returned: ${opportunities.length}`
        );

        for (const opp of opportunities) {
          const st = sourceStatusMap.get(opp.sourceName);
          if (st) {
            st.opportunitiesFound += 1;
          }
        }

        const finalSources = Array.from(sourceStatusMap.values());

        send({
          type: "step",
          step: "done",
          message: `Found ${opportunities.length} open opportunities`,
        });

        send({
          type: "result",
          opportunities,
          sources: finalSources,
          stats: {
            totalExtracted: allExtracted.length,
            droppedExpired,
            returned: opportunities.length,
          },
        });
      } catch (err) {
        console.error("[Pipeline Error]", err);
        let friendly =
          "Something went wrong while scanning opportunities. Please try again.";

        if (err instanceof TinyFishError) {
          friendly = err.friendlyMessage;
        } else if (err instanceof LlmApiError) {
          if (err.status === 429) {
            friendly =
              "OpenRouter free-tier rate limit hit. Wait a minute and try again.";
          } else if (err.status === 402) {
            friendly = "OpenRouter credits exhausted.";
          } else if (err.status === 503) {
            friendly =
              "OpenRouter model is temporarily unavailable (503). Please try again.";
          } else if (err.status === 401 || err.status === 403) {
            friendly = "Your OpenRouter API key looks missing or wrong.";
          } else if (err.status === 404) {
            friendly =
              "Configured OPENROUTER_MODEL was not found. Check .env.local.";
          }
        } else if (
          err instanceof Error &&
          (err.name === "TimeoutError" || /timeout|abort/i.test(err.message))
        ) {
          friendly = "The AI model timed out. Please try again.";
        }

        send({ type: "error", message: friendly });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
