// Stored digests. `facts` holds every number that appears in `text`; the text is built from the facts only (no AI, nothing invented).
export type DigestKind = "employee_week" | "manager_monday";

export type EmployeeWeekFacts = { tasksDone: number; prsMerged: number; kudosReceived: number; highlightsConfirmed: number; winsLogged: number };
export type ManagerMondayFacts = { people: number; recognisedThisMonth: number; reviewsWaiting: number; reviewsWaitingOver7Days: number };

export type DigestSection = { title: string; lines: string[] };

type Base = { personId: string; personName: string; periodStart: number; periodEnd: number; periodLabel: string; sections: DigestSection[]; text: string; generatedAt: number };
export type EmployeeWeekDigest = Base & { kind: "employee_week"; facts: EmployeeWeekFacts; kudos: { fromName: string; message: string }[]; highlights: string[]; wins: string[]; logWinPrompt: boolean };
export type ManagerMondayDigest = Base & {
  kind: "manager_monday";
  facts: ManagerMondayFacts;
  /** people with nothing recognised in the last 30 days, A to Z: a prompt to follow up, not a verdict */
  notRecognisedIn30Days: string[];
  /** messages only, never counts (a manager sees what was said, not how many) */
  kudosMessages: { toName: string; fromName: string; message: string }[];
  highlights: { personName: string; text: string }[];
};
export type StoredDigest<D = EmployeeWeekDigest | ManagerMondayDigest> = { id: string; readAt: number | null; digest: D };

export type DigestResponse = {
  employee: StoredDigest<EmployeeWeekDigest> | null;
  manager: StoredDigest<ManagerMondayDigest> | null;
  /** how digests reach people today: in the app. Email and push delivery are not built yet. */
  delivery: "in-app";
};
