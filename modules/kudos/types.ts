// Response types of /api/kudos/*, /api/hr/* and the appraisal export. The UI imports these; nothing here ranks or scores a person.

export type KudosVisibility = "org" | "team" | "private";
export type KudosSource = "app" | "slack" | "teams";
export const KUDOS_VISIBILITIES: readonly KudosVisibility[] = ["org", "team", "private"];
export const VALUE_TAG_SUGGESTIONS = ["ownership", "craft", "teamwork", "initiative", "customer", "learning", "kindness"] as const;

export const KUDOS_WEEKLY_LIMIT = 5; // per sender, in any rolling 7 days
export const KUDOS_PER_PERSON_LIMIT = 2; // to the same person, in any rolling 7 days
export const KUDOS_MESSAGE_MAX = 280;

export type KudosItem = {
  id: string;
  fromPersonId: string;
  fromName: string;
  toPersonId: string;
  toName: string;
  message: string;
  evidenceUrls: string[];
  valueTag: string | null;
  visibility: KudosVisibility;
  source: KudosSource;
  createdAt: number;
  /** "sent" / "received" when the viewer is the sender / recipient. */
  mine: "sent" | "received" | null;
  /** true when a moderator hid it. Only the sender and moderators ever see a hidden item. */
  hidden: boolean;
  /** moderators only */
  hiddenReason: string | null;
  hiddenAt: number | null;
  /** the viewer may hide it (HR, admins, or the recipient's manager) */
  canHide: boolean;
};

export type KudosYou = { sentThisWeek: number; remainingThisWeek: number; weeklyLimit: number; perPersonLimit: number; received: number };

export type KudosFeedResponse = {
  items: KudosItem[];
  /** pass as ?before= to get the next page; null when there is no more */
  nextBefore: number | null;
  /** the viewer's own sending allowance and received count. Nobody else's counts are ever returned. */
  you: KudosYou | null;
  valueTags: readonly string[];
  canModerate: boolean;
};

export type KudosSendResponse = { kudos: KudosItem; you: KudosYou };
export type KudosLimitCode = "weekly_limit" | "per_person_limit";
export type ApiErrorBody = { error: string; code?: string };

// ---- nomination cycles ----
export type CycleKind = "spotlight" | "orbit";
export type CycleStatus = "open" | "closed" | "shortlisted" | "decided";
export type NominationOutcome = "selected" | "special_mention" | "not_selected";

export type CycleView = {
  id: string;
  kind: CycleKind;
  title: string;
  periodLabel: string | null;
  status: CycleStatus;
  maxPerNominator: number;
  opensAt: number;
  closesAt: number | null;
  closedAt: number | null;
  shortlistedAt: number | null;
  decidedAt: number | null;
  /** can the viewer run this cycle (open, close, shortlist, decide)? HR, leadership, admins. */
  canManage: boolean;
  isPanel: boolean;
  /** the viewer's own nominating allowance in this cycle (null when they cannot nominate) */
  mine: { made: number; remaining: number; canNominate: boolean } | null;
  /** only for people who run the cycle or sit on its panel */
  nominationCount: number | null;
};

export type BlindNomination = { blind: true; id: string; label: string; citation: string; evidenceUrls: string[]; shortlisted: boolean };
export type RevealedNomination = {
  blind: false;
  id: string;
  nomineePersonId: string;
  nomineeName: string;
  nominatedByPersonId: string;
  nominatedByName: string;
  citation: string;
  evidenceUrls: string[];
  shortlisted: boolean;
  outcome: NominationOutcome | null;
  outcomeNote: string | null;
};
export type OwnNomination = {
  own: true;
  id: string;
  nomineePersonId: string;
  nomineeName: string;
  citation: string;
  evidenceUrls: string[];
  shortlisted: boolean;
  /** shown to the nominator only once the outcome is announced */
  outcome: NominationOutcome | null;
};

export type CycleDetailResponse = {
  cycle: CycleView;
  panel: { personId: string; name: string }[] | null;
  /** panel/managers: blind items while closed, full items once the shortlist is final. Others: empty. */
  nominations: (BlindNomination | RevealedNomination)[];
  /** the viewer's own nominations in this cycle (never anyone else's) */
  mine: OwnNomination[];
};
export type CycleListResponse = { cycles: CycleView[]; canManage: boolean };

/** A "Nominated by" entry on a person: kept whatever the outcome. */
export type NominatedByEntry = {
  nominationId: string;
  cycleId: string;
  cycleTitle: string;
  cycleKind: CycleKind;
  periodLabel: string | null;
  nominatedByPersonId: string;
  nominatedByName: string;
  citation: string;
  evidenceUrls: string[];
  outcome: NominationOutcome | null;
  outcomeNote: string | null;
  decidedAt: number | null;
};
export type NominatedByResponse = { personId: string; entries: NominatedByEntry[] };

// ---- HR views ----
export type CoverageSource = "highlight" | "win" | "kudos" | "nomination";
export type CoverageReasonCode = "thin_data_role" | "no_data" | "review_waiting" | "nothing_confirmed_yet";
export type CoveragePerson = {
  personId: string;
  name: string;
  role: string | null;
  team: string | null;
  lastRecognisedAt: number | null;
  lastSource: CoverageSource | null;
  /** the longest window with nothing recognised: 90 means nothing in 90 days; null means something within 30 days */
  nothingIn: 30 | 60 | 90 | null;
  /** a neutral explanation, only when nothing was recognised in 30 days */
  reason: { code: CoverageReasonCode; text: string } | null;
};
export type CoverageResponse = {
  /** every active person, A to Z. Never ordered by anything else. */
  people: CoveragePerson[];
  summary: { activePeople: number; nothingIn30: number; nothingIn60: number; nothingIn90: number };
  recognitionAvailable: boolean;
  asOf: number;
};

export type StaleItem = {
  highlightId: string;
  personId: string;
  personName: string;
  reviewerPersonId: string | null;
  reviewerName: string | null;
  text: string | null;
  createdAt: number;
  ageDays: number;
  escalatedAt: number | null;
};
export type StaleResponse = { items: StaleItem[]; thresholdDays: number; recognitionAvailable: boolean; asOf: number };

export type ReviewerRow = { personId: string; name: string; pending: number; confirmed: number; dismissed: number; snoozed: number; decided: number };
export type ReviewersResponse = { reviewers: ReviewerRow[]; recognitionAvailable: boolean; asOf: number };

// ---- appraisal export ----
export type AppraisalHighlight = { id: string; text: string; confirmedAt: number | null; reviewerName: string | null };
export type AppraisalWin = { id: string; title: string; description: string | null; evidenceUrls: string[]; occurredAt: number | null; status: string | null };
export type AppraisalKudos = { id: string; fromName: string; message: string; valueTag: string | null; evidenceUrls: string[]; createdAt: number };
export type AppraisalResponse = {
  person: { id: string; name: string; role: string | null };
  range: { from: number; to: number };
  highlights: AppraisalHighlight[];
  wins: AppraisalWin[];
  kudosReceived: AppraisalKudos[];
  nominations: NominatedByEntry[];
  recognitionAvailable: boolean;
  generatedAt: number;
};
