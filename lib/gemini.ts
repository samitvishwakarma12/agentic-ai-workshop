import { GoogleGenAI } from "@google/genai";
import { ALL_CATEGORIES, type OpportunityCategory } from "@/config/sources";
import type {
  ExtractedOpportunity,
  SearchResultItem,
  TriagePick,
  UnderstoodProfile,
} from "./types";

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is missing in environment");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: 25_000 },
  });
}

function getModelName(): string {
  return process.env.GEMINI_MODEL?.trim() || "gemini-3-flash-preview";
}

const FALLBACK_MODELS = [
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.1-flash-lite-preview",
  "gemini-flash-lite-latest",
];

async function generateJsonText(prompt: string): Promise<string | undefined> {
  const ai = getGeminiClient();
  const candidates = Array.from(new Set([getModelName(), ...FALLBACK_MODELS]));
  let lastError: unknown;

  for (const model of candidates) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
        },
      });
      return response.text;
    } catch (err) {
      lastError = err;
      const status =
        err && typeof err === "object" && "status" in err
          ? (err as { status?: number }).status
          : undefined;
      const isTimeout =
        err instanceof Error &&
        /timeout|abort/i.test(err.message);
      if (status === 429 || status === 503 || status === 404 || isTimeout) {
        console.warn(
          `[Gemini] Model ${model} failed (${status ?? "timeout"}), trying fallback...`
        );
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}

function parseJsonResponse<T>(rawText: string | undefined, fallback: T): T {
  if (!rawText) return fallback;
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    console.warn("[Gemini] Failed to parse JSON:", cleaned.slice(0, 300));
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
  const validCategories = (parsed.categories ?? []).filter((c): c is OpportunityCategory =>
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

  return parsed.slice(0, 10).map((item) => ({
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
    stipend_or_prize: item.stipend_or_prize ? String(item.stipend_or_prize).trim() : null,
    link: item.link && item.link.startsWith("http") ? item.link : params.url,
    evidence: String(item.evidence || "").trim(),
    keyword_matches: Array.isArray(item.keyword_matches) ? item.keyword_matches : [],
    fit_score: Math.min(10, Math.max(1, Number(item.fit_score) || 5)),
    why_it_fits: String(item.why_it_fits || "").trim(),
  })).filter((item) => item.title.length > 0);
}
