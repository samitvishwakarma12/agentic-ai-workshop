"use client";

import { ExternalLink, MapPin, Calendar, Award, CheckCircle2 } from "lucide-react";
import type { OpportunityItem, OpportunityType } from "@/lib/types";

const TYPE_BADGE_COLORS: Record<OpportunityType, string> = {
  Internship:
    "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
  Hackathon:
    "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800",
  Competition:
    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800",
  Scholarship:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
  Fellowship:
    "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
  "Open Source":
    "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800",
};

export function daysUntilDeadline(deadlineIso: string | null): number | null {
  if (!deadlineIso) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${deadlineIso}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function OpportunityCard({ item }: { item: OpportunityItem }) {
  const daysLeft = daysUntilDeadline(item.deadline_iso);
  const isClosingSoon = daysLeft !== null && daysLeft >= 0 && daysLeft <= 7;

  const scoreColor =
    item.fit_score >= 8
      ? "bg-emerald-100 text-emerald-800 ring-emerald-500/30 dark:bg-emerald-950/70 dark:text-emerald-300 dark:ring-emerald-500/40"
      : item.fit_score >= 5
        ? "bg-amber-100 text-amber-800 ring-amber-500/30 dark:bg-amber-950/70 dark:text-amber-300 dark:ring-amber-500/40"
        : "bg-slate-100 text-slate-700 ring-slate-400/30 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-600";

  return (
    <article className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition hover:border-indigo-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-700">
      <div>
        <div className="flex items-start justify-between gap-3">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
              TYPE_BADGE_COLORS[item.type] ?? TYPE_BADGE_COLORS.Internship
            }`}
          >
            {item.type}
          </span>
          <div
            title={`Fit score: ${item.fit_score}/10`}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ring-2 ${scoreColor}`}
          >
            {item.fit_score}
          </div>
        </div>

        <h3 className="mt-3 text-base font-semibold leading-snug text-slate-900 dark:text-slate-100">
          {item.title}
        </h3>
        <p className="mt-0.5 text-sm font-medium text-slate-600 dark:text-slate-400">
          {item.organization}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400">
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-3.5 w-3.5 text-slate-400" />
            {item.mode}
            {item.location ? ` · ${item.location}` : ""}
          </span>

          <span
            className={`inline-flex items-center gap-1 font-medium ${
              item.deadline_iso === null
                ? "text-slate-400 dark:text-slate-500"
                : isClosingSoon
                  ? "text-red-600 dark:text-red-400"
                  : "text-slate-700 dark:text-slate-300"
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            {item.deadline_iso
              ? `${item.deadline_text || item.deadline_iso}${
                  isClosingSoon
                    ? daysLeft === 0
                      ? " (Today!)"
                      : ` (${daysLeft}d left)`
                    : ""
                }`
              : item.deadline_text
                ? `${item.deadline_text} · check link`
                : "Deadline not listed - check link"}
          </span>
        </div>

        {item.stipend_or_prize && (
          <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 dark:bg-slate-800/80 dark:text-slate-300">
            <Award className="h-3.5 w-3.5 text-indigo-500" />
            {item.stipend_or_prize}
          </div>
        )}

        <p className="mt-3 flex items-start gap-1.5 text-xs text-slate-600 dark:text-slate-400">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
          <span>{item.eligibility}</span>
        </p>

        {item.why_it_fits && (
          <p className="mt-3 text-xs italic leading-relaxed text-slate-700 dark:text-slate-300">
            &ldquo;{item.why_it_fits}&rdquo;
          </p>
        )}

        {item.keyword_matches.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {item.keyword_matches.slice(0, 5).map((kw) => (
              <span
                key={kw}
                className="rounded-md bg-indigo-50/80 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300"
              >
                {kw}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
        <span className="truncate text-xs text-slate-400 dark:text-slate-500">
          via {item.sourceName}
        </span>
        <a
          href={item.link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 dark:focus:ring-offset-slate-900"
        >
          Apply / View
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </article>
  );
}
