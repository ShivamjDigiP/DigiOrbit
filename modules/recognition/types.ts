// Shared types for recognition: highlights (AI-spotted, a human confirms), wins (self-logged) and private workload notes.
// Response types for /api/recognition/* live here so screens and tests import exactly what the routes return.

export const RULE_KEYS = ["off_hours_fix", "cross_team_review", "review_load", "unblocked_someone", "client_call_outside_hours"] as const;
export type RuleKey = (typeof RULE_KEYS)[number];
export const RULE_LABEL: Record<RuleKey, string> = {
  off_hours_fix: "Fix outside usual hours",
  cross_team_review: "Reviews in other teams' repositories",
  review_load: "Review load above their own usual",
  unblocked_someone: "Unblocked a teammate",
  client_call_outside_hours: "Client call outside usual hours",
};

export type HighlightStatus = "pending" | "confirmed" | "dismissed" | "snoozed";
export type EvidenceItem = { label: string; url: string; at: number | null };
// Plain facts only (counts, dates, repository names). Never a score, never lines of code.
export type Evidence = { items: EvidenceItem[]; facts: Record<string, string | number> };

export type HighlightRow = {
  id: string;
  workspace_id: string;
  person_id: string;
  rule_key: RuleKey;
  dedupe_key: string;
  status: HighlightStatus;
  evidence_json: string;
  draft_text: string;
  final_text: string | null;
  occurred_at: number;
  reviewer_person_id: string | null;
  original_reviewer_person_id: string | null;
  reviewed_by_person_id: string | null;
  dismiss_reason: string | null;
  snoozed_until: number | null;
  clock_start: number;
  escalation_level: number;
  escalated_at: number | null;
  stale_at: number | null;
  reviewed_at: number | null;
  ai_run_id: string | null;
  created_at: number;
};

export type PersonRef = { id: string; name: string };

// What everyone who may see a CONFIRMED highlight gets. No draft, no reviewer notes, no dismiss reason.
export type ConfirmedHighlight = {
  id: string;
  personId: string;
  ruleKey: RuleKey;
  ruleLabel: string;
  text: string;
  evidence: Evidence;
  occurredAt: number;
  confirmedAt: number;
  confirmedBy: PersonRef | null;
};

// What the reviewer (and HR in the audit view) sees of any highlight.
export type QueueHighlight = {
  id: string;
  person: PersonRef;
  ruleKey: RuleKey;
  ruleLabel: string;
  status: HighlightStatus;
  draftText: string;
  finalText: string | null;
  evidence: Evidence;
  occurredAt: number;
  createdAt: number;
  snoozedUntil: number | null;
  escalatedAt: number | null;
  stale: boolean;
  reviewer: PersonRef | null;
  dismissReason: string | null; // only filled in the HR audit view
  aiDrafted: boolean;
};

export type QueueResponse = { items: QueueHighlight[]; reviewerPersonId: string | null };
export type ReviewAction =
  | { action: "confirm" }
  | { action: "edit"; text: string; confirm?: boolean } // confirm defaults to true: "edit and confirm"; false only saves the wording
  | { action: "dismiss"; reason: string }
  | { action: "snooze"; days?: number };
export type ReviewResponse = { ok: true; highlight: QueueHighlight };

export type WinStatus = "logged" | "acknowledged" | "question";
export type WinRef = { kind: "task"; source: string; externalId: string } | { kind: "pr"; repo: string; number: number };
export type Win = {
  id: string;
  personId: string;
  title: string;
  description: string;
  evidenceUrls: string[];
  evidenceRefs: WinRef[];
  occurredOn: string;
  category: string;
  status: WinStatus;
  feedOptIn: boolean;
  acknowledgedBy: PersonRef | null;
  acknowledgedAt: number | null;
  question: string | null;
  questionBy: PersonRef | null;
  questionAt: number | null;
  createdAt: number;
};
export type WinInput = { title: string; description?: string; evidenceUrls?: string[]; evidenceRefs?: WinRef[]; occurredOn: string; category?: string; feedOptIn?: boolean };
export type WinsResponse = { wins: Win[] };
export type WinResponse = { ok: true; win: Win };
export type WinAction = { action: "acknowledge" } | { action: "question"; text: string } | { action: "feed"; feedOptIn: boolean };

export type PersonRecognitionResponse = { personId: string; highlights: ConfirmedHighlight[]; wins: Win[] };

export type WorkloadNote = { id: string; person: PersonRef; summary: string; evidence: Evidence; createdAt: number; seenAt: number | null };
export type WorkloadNotesResponse = { notes: WorkloadNote[] };

export type RunSummary = { people: number; created: number; alreadyHad: number; workloadNotes: number; escalated: number; stale: number };
export type RunResponse = { ok: true; summary: RunSummary };
