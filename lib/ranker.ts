import type { OpportunityItem } from "./types";

function normalizeKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function infoScore(item: OpportunityItem): number {
  let score = item.fit_score;
  if (item.deadline_iso) score += 3;
  if (item.stipend_or_prize) score += 2;
  if (item.evidence) score += 1;
  if (item.link) score += 1;
  return score;
}

export interface RankResult {
  opportunities: OpportunityItem[];
  droppedExpired: number;
}

export function validateAndRank(
  items: OpportunityItem[],
  todayIso: string
): RankResult {
  let droppedExpired = 0;
  const active: OpportunityItem[] = [];

  for (const item of items) {
    if (item.deadline_iso && item.deadline_iso < todayIso) {
      droppedExpired++;
      console.log(
        `[Ranker] Dropped expired item: "${item.title}" (deadline ${item.deadline_iso} < ${todayIso})`
      );
      continue;
    }
    active.push(item);
  }

  // Dedupe by normalized title + organization, keeping the richer entry
  const dedupedMap = new Map<string, OpportunityItem>();
  for (const item of active) {
    const key = `${normalizeKey(item.title)}::${normalizeKey(item.organization)}`;
    const existing = dedupedMap.get(key);
    if (!existing || infoScore(item) > infoScore(existing)) {
      dedupedMap.set(key, item);
    }
  }

  const deduped = Array.from(dedupedMap.values());

  deduped.sort((a, b) => {
    if (b.fit_score !== a.fit_score) {
      return b.fit_score - a.fit_score;
    }
    if (a.deadline_iso && b.deadline_iso) {
      return a.deadline_iso.localeCompare(b.deadline_iso);
    }
    if (a.deadline_iso) return -1;
    if (b.deadline_iso) return 1;
    return 0;
  });

  return {
    opportunities: deduped.slice(0, 30),
    droppedExpired,
  };
}
