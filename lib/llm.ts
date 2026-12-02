import { ALL_CATEGORIES, type OpportunityCategory } from "@/config/sources";
import type {
  ExtractedOpportunity,
  SearchResultItem,
  TriagePick,
  UnderstoodProfile,
} from "./types";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const REQUEST_TIMEOUT_MS = 90_000;

export class LlmApiError extends Error {
  status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "LlmApiError";
    this.status = status;
  }
}

function getApiKey(): string {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) {
    throw new LlmApiError("OPENROUTER_API_KEY is missing in environment", 401);
  }
  return key;
}

function getModelName(): string {
  return process.env.OPENROUTER_MODEL?.trim() || "openrouter/free";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateJsonText(prompt: string): Promise<string | undefined> {
  const apiKey = getApiKey();
  const model = getModelName();

  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await fetch(OPENROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "http://localhost:3000",
          "X-Title": "Opportunity Radar",
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "system",
              content:
                "You are a precise JSON extraction assistant. Output ONLY valid JSON with no markdown fences or extra commentary.",
            },
            { role: "user", content: prompt },
          ],
          temperature: 0.2,
          max_tokens: 2048,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      const isTimeout =
        err instanceof Error &&
        (err.name === "TimeoutError" ||
          err.name === "AbortError" ||
          /timeout|abort/i.test(err.message));
      if (isTimeout && attempt === 0) {
        console.warn(`[OpenRouter] Timeout on ${model}, retrying once...`);
        await sleep(1000);
        continue;
      }
      throw err;
    }

    if (res.status === 429 || res.status === 503) {
      if (attempt === 0) {
        console.warn(
          `[OpenRouter] HTTP ${res.status} on ${model}, retrying after 2s...`
        );
        await sleep(2000);
        continue;
      }
      const errBody = await res.text().catch(() => "");
      throw new LlmApiError(
        `OpenRouter HTTP ${res.status}: ${errBody.slice(0, 200)}`,
        res.status
      );
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new LlmApiError(
        `OpenRouter HTTP ${res.status}: ${errBody.slice(0, 200)}`,
        res.status
      );
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    return typeof content === "string" ? content : undefined;
  }

  return undefined;
}

function parseJsonResponse<T>(rawText: string | undefined, fallback: T): T {
  if (!rawText) return fallback;
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Try extracting first JSON object or array if model added prose around it
    const firstBrace = cleaned.indexOf("{");
    const firstBracket = cleaned.indexOf("[");
    const start =
      firstBrace === -1
        ? firstBracket
        : firstBracket === -1
          ? firstBrace
          : Math.min(firstBrace, firstBracket);

    if (start !== -1) {
      const openChar = cleaned[start];
      const closeChar = openChar === "{" ? "}" : "]";
      const end = cleaned.lastIndexOf(closeChar);
      if (end > start) {
        try {
          return JSON.parse(cleaned.slice(start, end + 1)) as T;
        } catch {
          // fall through
        }
      }
    }

    console.warn("[OpenRouter] Failed to parse JSON:", cleaned.slice(0, 300));
    return fallback;
  }
}

export async function understandUser(
  lookingFor: string,
  profile: string,
  selectedCategories: OpportunityCategory[] | undefined,
  todayIso: string
): Promise<UnderstoodProfile> {
  const categoryHint =
    selectedCategories && selectedCategories.length > 0
      ? `The user pre-selected these categories: ${selectedCategories.join(", ")}.`
      : `Choose the most relevant categories from: ${ALL_CATEGORIES.join(", ")}.`;

  const prompt = `You are helping an Indian college student find currently open opportunities.
Today's date: ${todayIso}

Student is looking for:
${lookingFor}

Student profile:
${profile}

${categoryHint}

Return a single JSON object with this exact structure:
{
  "categories": ["...from: Internships, Hackathons, Competitions, Scholarships, Fellowships, Open Source..."],
  "keywords": ["5-8 specific keywords, e.g. machine learning, NLP, Python, stipend"],
  "skills": ["extracted technical or domain skills"],
  "level": "1st year | 2nd year | 3rd year | final year | graduate",
  "location_preference": "remote | <city> | any",
  "search_queries": ["5 short, specific search queries combining keywords with opportunity words like 'internship apply', 'hackathon registration open', 'scholarship 2026-27 last date', 'fellowship 2027 apply'"]
}`;

  const text = await generateJsonText(prompt);
  const parsed = parseJsonResponse<Partial<UnderstoodProfile>>(text, {});
  const validCategories = (parsed.categories ?? []).filter(
    (c): c is OpportunityCategory =>
      ALL_CATEGORIES.includes(c as OpportunityCategory)
  );

  return {
    categories:
      selectedCategories && selectedCategories.length > 0
        ? selectedCategories
        : validCategories.length > 0
          ? validCategories
          : ALL_CATEGORIES,
    keywords: Array.isArray(parsed.keywords) ? parsed.keywords.slice(0, 8) : [],
    skills: Array.isArray(parsed.skills) ? parsed.skills : [],
    level: parsed.level || "3rd year",
    location_preference: parsed.location_preference || "any",
    search_queries: Array.isArray(parsed.search_queries)
      ? parsed.search_queries.slice(0, 5)
      : [lookingFor],
  };
}

export async function triageSearchResults(
  results: SearchResultItem[],
  keywords: string[],
  todayIso: string
): Promise<TriagePick[]> {
  if (results.length === 0) return [];

  const compactResults = results.map((r) => ({
    title: r.title,
    snippet: r.snippet,
    url: r.url,
    date: r.date ?? null,
  }));

  const prompt = `Today's date is ${todayIso}.
Keywords: ${keywords.join(", ")}

Review these search results and pick the 8 most promising URLs that look like a SPECIFIC opportunity page or a live listing page for Indian college students.
Reject listicles ("top 10", "best", "how to", "tips"), news recaps, winners/results pages, and anything clearly past its date.

Search results:
${JSON.stringify(compactResults)}

Return a JSON array of up to 8 objects:
[{ "url": "...", "reason": "brief reason why this looks promising and currently open" }]`;

  const text = await generateJsonText(prompt);
  const parsed = parseJsonResponse<TriagePick[]>(text, []);
  return Array.isArray(parsed)
    ? parsed.filter((item) => item && typeof item.url === "string").slice(0, 8)
    : [];
}

export async function extractOpportunities(params: {
  text: string;
  url: string;
  sourceName: string;
  todayIso: string;
  keywords: string[];
  profile: string;
}): Promise<ExtractedOpportunity[]> {
  const truncatedText = params.text.slice(0, 20_000);

  const prompt = `Today's date is ${params.todayIso}.
Source name: ${params.sourceName}
Page URL: ${params.url}
User keywords: ${params.keywords.join(", ")}
Student profile: ${params.profile}

Extract ONLY real, specific opportunities that are currently open or upcoming as of today (${params.todayIso}).
Ignore ads, navigation, and expired items. If the page only shows past dates or the program is between cycles, return an empty array [].
NEVER invent or guess deadlines.

Return a JSON array, max 10 items:
[{
  "title": "string",
  "organization": "string",
  "type": "Internship|Hackathon|Competition|Scholarship|Fellowship|Open Source",
  "mode": "Online|In-person|Hybrid|Remote|Unknown",
  "location": "string",
  "deadline_text": "string or null",
  "deadline_iso": "YYYY-MM-DD or null",
  "eligibility": "one line",
  "stipend_or_prize": "string or null",
  "link": "the specific opportunity URL if present in the page, otherwise ${params.url}",
  "evidence": "short quote from the page showing the deadline or open status",
  "keyword_matches": ["which user keywords it matches"],
  "fit_score": 1,
  "why_it_fits": "one sentence written directly to the student"
}]

Page text:
${truncatedText}`;

  const text = await generateJsonText(prompt);
  const parsed = parseJsonResponse<ExtractedOpportunity[]>(text, []);
  if (!Array.isArray(parsed)) return [];

  return parsed
    .slice(0, 10)
    .map((item) => ({
      title: String(item.title || "").trim(),
      organization: String(item.organization || params.sourceName).trim(),
      type: item.type || "Internship",
      mode: item.mode || "Unknown",
      location: String(item.location || "India").trim(),
      deadline_text: item.deadline_text ? String(item.deadline_text).trim() : null,
      deadline_iso:
        item.deadline_iso && /^\d{4}-\d{2}-\d{2}$/.test(item.deadline_iso)
          ? item.deadline_iso
          : null,
      eligibility: String(item.eligibility || "Check link for eligibility").trim(),
      stipend_or_prize: item.stipend_or_prize
        ? String(item.stipend_or_prize).trim()
        : null,
      link: item.link && item.link.startsWith("http") ? item.link : params.url,
      evidence: String(item.evidence || "").trim(),
      keyword_matches: Array.isArray(item.keyword_matches)
        ? item.keyword_matches
        : [],
      fit_score: Math.min(10, Math.max(1, Number(item.fit_score) || 5)),
      why_it_fits: String(item.why_it_fits || "").trim(),
    }))
    .filter((item) => item.title.length > 0);
}
