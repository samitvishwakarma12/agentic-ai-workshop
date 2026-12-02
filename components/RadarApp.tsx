"use client";

import { useMemo, useState } from "react";
import {
  Radar,
  Search,
  Sparkles,
  Check,
  Loader2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Moon,
  Sun,
  Clock,
} from "lucide-react";
import {
  ALL_CATEGORIES,
  TRUSTED_SOURCES,
  type OpportunityCategory,
} from "@/config/sources";
import type {
  OpportunityItem,
  OpportunityType,
  PipelineStepId,
  RadarSSEEvent,
  SourceStatus,
} from "@/lib/types";
import { daysUntilDeadline, OpportunityCard } from "./OpportunityCard";

const EXAMPLES = [
  {
    label: "Paid AI/ML internship, 3rd year B.Tech",
    lookingFor: "Paid AI/ML or Data Science internship, remote or Bengaluru",
    profile:
      "3rd year B.Tech CSE student in India. Skills: Python, PyTorch, NLP, FastAPI, SQL. Looking for summer/part-time internships with stipend.",
    categories: ["Internships"] as OpportunityCategory[],
  },
  {
    label: "Hackathons for beginners in web dev",
    lookingFor: "Beginner-friendly online or hybrid web development hackathons",
    profile:
      "2nd year B.Tech IT student in Pune. Skills: React, Next.js, Tailwind CSS, Node.js. Interested in building full-stack products and winning prizes.",
    categories: ["Hackathons"] as OpportunityCategory[],
  },
  {
    label: "Scholarships for engineering students",
    lookingFor: "Merit or need-based scholarships and research fellowships for Indian engineering students",
    profile:
      "2nd year B.E. Computer Engineering student in India, CGPA 8.9. Interested in STEM scholarships, research fellowships, and global exchange funding.",
    categories: ["Scholarships", "Fellowships"] as OpportunityCategory[],
  },
];

const PIPELINE_STEPS: Array<{ id: PipelineStepId; label: string }> = [
  { id: "understand", label: "Understanding you" },
  { id: "search", label: "Searching trusted sites" },
  { id: "read", label: "Reading pages" },
  { id: "match", label: "Matching" },
  { id: "done", label: "Done" },
];

const DEFAULT_SOURCES: SourceStatus[] = TRUSTED_SOURCES.map((s) => ({
  ...s,
  status: "unused",
  opportunitiesFound: 0,
}));

export function RadarApp() {
  const [darkMode, setDarkMode] = useState(false);
  const [lookingFor, setLookingFor] = useState("");
  const [profile, setProfile] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<OpportunityCategory[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [currentStep, setCurrentStep] = useState<PipelineStepId | null>(null);
  const [stepMessage, setStepMessage] = useState("");
  const [keywords, setKeywords] = useState<string[]>([]);
  const [readingUrls, setReadingUrls] = useState<Array<{ url: string; label: string }>>([]);
  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [sources, setSources] = useState<SourceStatus[]>(DEFAULT_SOURCES);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filters
  const [typeFilter, setTypeFilter] = useState<OpportunityType | "All">("All");
  const [closingSoonOnly, setClosingSoonOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"best" | "deadline">("best");
  const [sourcesOpen, setSourcesOpen] = useState(false);

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      if (typeof document !== "undefined") {
        document.documentElement.classList.toggle("dark", next);
      }
      return next;
    });
  };

  const toggleCategory = (cat: OpportunityCategory) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const applyExample = (ex: (typeof EXAMPLES)[number]) => {
    setLookingFor(ex.lookingFor);
    setProfile(ex.profile);
    setSelectedCategories(ex.categories);
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookingFor.trim() && !profile.trim()) {
      setErrorMsg("Please enter what you are looking for or a short profile.");
      return;
    }

    setIsLoading(true);
    setHasSearched(true);
    setErrorMsg(null);
    setCurrentStep("understand");
    setStepMessage("Starting Opportunity Radar...");
    setKeywords([]);
    setReadingUrls([]);
    setOpportunities([]);
    setSources(DEFAULT_SOURCES);
    setTypeFilter("All");
    setClosingSoonOnly(false);

    try {
      const res = await fetch("/api/radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lookingFor,
          profile,
          categories: selectedCategories,
        }),
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || "Failed to start Opportunity Radar.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";

        for (const part of parts) {
          const line = part
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;

          const event = JSON.parse(line.slice(6)) as RadarSSEEvent;
          if (event.type === "step") {
            setCurrentStep(event.step);
            setStepMessage(event.message);
          } else if (event.type === "keywords") {
            setKeywords(event.keywords);
          } else if (event.type === "reading") {
            setReadingUrls(event.urls);
          } else if (event.type === "sources") {
            setSources(event.sources);
          } else if (event.type === "result") {
            setOpportunities(event.opportunities);
            setSources(event.sources);
            setCurrentStep("done");
          } else if (event.type === "error") {
            setErrorMsg(event.message);
          }
        }
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Couldn't reach Opportunity Radar."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const filteredOpportunities = useMemo(() => {
    let list = [...opportunities];

    if (typeFilter !== "All") {
      list = list.filter((item) => item.type === typeFilter);
    }

    if (closingSoonOnly) {
      list = list.filter((item) => {
        const d = daysUntilDeadline(item.deadline_iso);
        return d !== null && d >= 0 && d <= 7;
      });
    }

    if (sortBy === "deadline") {
      list.sort((a, b) => {
        if (a.deadline_iso && b.deadline_iso) {
          return a.deadline_iso.localeCompare(b.deadline_iso);
        }
        if (a.deadline_iso) return -1;
        if (b.deadline_iso) return 1;
        return b.fit_score - a.fit_score;
      });
    } else {
      list.sort((a, b) => b.fit_score - a.fit_score);
    }

    return list;
  }, [opportunities, typeFilter, closingSoonOnly, sortBy]);

  const currentStepIndex = currentStep
    ? PIPELINE_STEPS.findIndex((s) => s.id === currentStep)
    : -1;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Top Bar */}
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
            <Radar className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
              Opportunity Radar
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
              Live opportunities from 20 trusted sources, matched to you
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleDarkMode}
          aria-label="Toggle dark mode"
          className="rounded-xl border border-slate-200 bg-white p-2.5 text-slate-600 shadow-sm transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </header>

      {/* Search Form */}
      <section className="mt-8 rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-8">
        <form onSubmit={handleSearch} className="space-y-5">
          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <label
                htmlFor="lookingFor"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                What are you looking for?
              </label>
              <textarea
                id="lookingFor"
                rows={3}
                value={lookingFor}
                onChange={(e) => setLookingFor(e.target.value)}
                placeholder="e.g. paid ML internship, remote, or AI hackathons this month"
                className="mt-2 w-full rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100 dark:focus:border-indigo-400 dark:focus:bg-slate-800"
              />
            </div>

            <div>
              <label
                htmlFor="profile"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                About you
              </label>
              <textarea
                id="profile"
                rows={3}
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
                placeholder="Course, year, college/city, skills, interests (e.g. 3rd year B.Tech CSE, Bengaluru, Python, React, PyTorch)"
                className="mt-2 w-full rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100 dark:focus:border-indigo-400 dark:focus:bg-slate-800"
              />
            </div>
          </div>

          {/* Category Chips */}
          <div>
            <span className="block text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Categories (leave All to let AI decide)
            </span>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedCategories([])}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                  selectedCategories.length === 0
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                All
              </button>
              {ALL_CATEGORIES.map((cat) => {
                const active = selectedCategories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggleCategory(cat)}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Example Buttons + Submit */}
          <div className="flex flex-col gap-4 border-t border-slate-100 pt-4 dark:border-slate-800 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                Try:
              </span>
              {EXAMPLES.map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  onClick={() => applyExample(ex)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-indigo-700 dark:hover:text-indigo-300"
                >
                  {ex.label}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Scanning live sources...
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  Find opportunities
                </>
              )}
            </button>
          </div>
        </form>
      </section>

      {/* Error Banner */}
      {errorMsg && (
        <div className="mt-6 flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Live Progress Tracker */}
      {currentStep && (
        <section className="mt-6 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              {PIPELINE_STEPS.map((step, idx) => {
                const isDone =
                  currentStep === "done" || idx < currentStepIndex;
                const isActive =
                  currentStep !== "done" && idx === currentStepIndex;

                return (
                  <div key={step.id} className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                        isDone
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : isActive
                            ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/30 dark:bg-indigo-950/60 dark:text-indigo-300"
                            : "bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500"
                      }`}
                    >
                      {isDone ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : isActive ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <span className="h-2 w-2 rounded-full bg-current" />
                      )}
                      {step.label}
                    </span>
                    {idx < PIPELINE_STEPS.length - 1 && (
                      <span className="text-slate-300 dark:text-slate-700">→</span>
                    )}
                  </div>
                );
              })}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {stepMessage}
            </span>
          </div>

          {/* Extracted Keywords */}
          {keywords.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
              <span className="mr-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                AI understood:
              </span>
              {keywords.map((kw) => (
                <span
                  key={kw}
                  className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                >
                  {kw}
                </span>
              ))}
            </div>
          )}

          {/* Pages Being Read */}
          {readingUrls.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                Pages read:
              </span>
              {readingUrls.map((u) => (
                <span
                  key={u.url}
                  title={u.url}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  {u.label}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Results Filters & Grid */}
      {hasSearched && !isLoading && (
        <section className="mt-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["All", ...ALL_CATEGORIES] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t as OpportunityType | "All")}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    typeFilter === t
                      ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                      : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setClosingSoonOnly((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  closingSoonOnly
                    ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                Closing soon (≤7d)
              </button>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as "best" | "deadline")}
                aria-label="Sort opportunities"
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
              >
                <option value="best">Sort: Best match</option>
                <option value="deadline">Sort: Nearest deadline</option>
              </select>
            </div>
          </div>

          {filteredOpportunities.length > 0 ? (
            <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredOpportunities.map((item, idx) => (
                <OpportunityCard key={`${item.link}-${idx}`} item={item} />
              ))}
            </div>
          ) : (
            <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No currently open opportunities matched your filters.
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Try broadening your keywords, selecting &ldquo;All&rdquo; categories, or turning off &ldquo;Closing soon&rdquo;.
              </p>
            </div>
          )}
        </section>
      )}

      {/* Collapsible Sources Panel */}
      <section className="mt-8 rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <button
          type="button"
          onClick={() => setSourcesOpen((v) => !v)}
          className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-semibold text-slate-800 dark:text-slate-200"
        >
          <span>Sources ({sources.length} trusted portals)</span>
          {sourcesOpen ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {sourcesOpen && (
          <div className="grid gap-2.5 border-t border-slate-100 p-5 dark:border-slate-800 sm:grid-cols-2 lg:grid-cols-4">
            {sources.map((src) => {
              const dotClass =
                src.status === "ok"
                  ? "bg-emerald-500"
                  : src.status === "thin"
                    ? "bg-amber-500"
                    : src.status === "failed"
                      ? "bg-red-500"
                      : "bg-slate-300 dark:bg-slate-600";

              return (
                <div
                  key={src.name}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/50"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotClass}`} />
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="truncate font-medium text-slate-700 hover:underline dark:text-slate-200"
                    >
                      {src.name}
                    </a>
                  </div>
                  <span className="ml-2 shrink-0 rounded-md bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                    {src.opportunitiesFound}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
