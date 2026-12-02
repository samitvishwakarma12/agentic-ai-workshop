import type { OpportunityCategory } from "@/config/sources";

export interface RadarRequest {
  lookingFor: string;
  profile: string;
  categories?: OpportunityCategory[];
}

export interface UnderstoodProfile {
  categories: OpportunityCategory[];
  keywords: string[];
  skills: string[];
  level: string;
  location_preference: string;
  search_queries: string[];
}

export interface SearchResultItem {
  position?: number;
  title: string;
  snippet: string;
  url: string;
  site_name?: string;
  date?: string;
}

export interface TriagePick {
  url: string;
  reason: string;
}

export type OpportunityType =
  | "Internship"
  | "Hackathon"
  | "Competition"
  | "Scholarship"
  | "Fellowship"
  | "Open Source";

export type OpportunityMode =
  | "Online"
  | "In-person"
  | "Hybrid"
  | "Remote"
  | "Unknown";

export interface ExtractedOpportunity {
  title: string;
  organization: string;
  type: OpportunityType;
  mode: OpportunityMode;
  location: string;
  deadline_text: string | null;
  deadline_iso: string | null;
  eligibility: string;
  stipend_or_prize: string | null;
  link: string;
  evidence: string;
  keyword_matches: string[];
  fit_score: number;
  why_it_fits: string;
}

export interface OpportunityItem extends ExtractedOpportunity {
  sourceName: string;
}

export type SourceHealthStatus = "ok" | "thin" | "failed" | "unused";

export interface SourceStatus {
  name: string;
  url: string;
  domain: string;
  category: OpportunityCategory;
  jsHeavy: boolean;
  status: SourceHealthStatus;
  opportunitiesFound: number;
  chars?: number;
}

export type PipelineStepId =
  | "understand"
  | "search"
  | "read"
  | "match"
  | "done";

export type RadarSSEEvent =
  | {
      type: "step";
      step: PipelineStepId;
      message: string;
    }
  | {
      type: "keywords";
      keywords: string[];
      categories: OpportunityCategory[];
    }
  | {
      type: "reading";
      urls: Array<{ url: string; label: string }>;
    }
  | {
      type: "sources";
      sources: SourceStatus[];
    }
  | {
      type: "result";
      opportunities: OpportunityItem[];
      sources: SourceStatus[];
      stats: {
        totalExtracted: number;
        droppedExpired: number;
        returned: number;
      };
    }
  | {
      type: "error";
      message: string;
    };
