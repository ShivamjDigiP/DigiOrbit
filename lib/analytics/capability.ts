import { ALL_DAYS, DAY, WEEK, periodLabel, type Dataset, type Person } from "./types";
import { personMetrics, weeklyThroughput, type PersonMetrics } from "./metrics";
import { hashSeed, mulberry32, percentile, round } from "./stats";

// The "capability model": a transparent statistical baseline per person, not a trained black box.
//  - What a person delivers is learned ONLY from their own weekly history. Their designation (junior / mid / senior) is
//    never used to guess a pace: that would judge people by title instead of by what they did.
//  - With too little history (fewer than 5 finished tasks in the last 12 weeks) there is no forecast at all: the screens
//    and the assistant say "not enough history" rather than invent one.
//  - Forecasts resample that weekly history (Monte Carlo), so the answer is a range with a confidence, not one date.
const MIN_SAMPLES = 5;

export type Confidence = "none" | "low" | "medium" | "high";

export type CapabilityProfile = {
  weeksOfHistory: number; // calendar weeks since they joined (capped at 12): 20 tasks in 2 weeks is not a track record
  samples: number; // completed tasks in the last 90 days
  confidence: Confidence; // "none" means too little history to forecast
  observedPerWeek: number;
  weekly: number[]; // completed per week over the last 12 weeks (only weeks since they joined), oldest first
};

export function capabilityProfile(ds: Dataset, person: Person, now: number): CapabilityProfile {
  const all = weeklyThroughput(ds.tasks, person.id, now, 12);
  // weeks before they joined are not zero output, just no data: only use the weeks they were here
  const present = Math.min(12, Math.max(1, Math.ceil((now - person.startDate) / WEEK)));
  const weekly = all.slice(12 - present);
  const samples = weekly.reduce((a, b) => a + b, 0);
  const observedPerWeek = samples / present;
  const bySamples: Confidence = samples < MIN_SAMPLES ? "none" : samples < 10 ? "low" : samples < 20 ? "medium" : "high";
  // calendar cap: under 4 weeks of history is at most "low", under 8 weeks at most "medium"
  const cap: Confidence = present < 4 ? "low" : present < 8 ? "medium" : "high";
  const order: Confidence[] = ["none", "low", "medium", "high"];
  return {
    weeksOfHistory: present,
    samples,
    confidence: order[Math.min(order.indexOf(bySamples), order.indexOf(cap))],
    observedPerWeek: round(observedPerWeek, 2),
    weekly,
  };
}

const MAX_WEEKS = 104;

// one week drawn from the person's own history
const drawWeek = (profile: CapabilityProfile, rand: () => number) => profile.weekly[Math.floor(rand() * profile.weekly.length)];

export type Forecast = {
  tasks: number;
  p50: number; // epoch ms
  p80: number;
  p95: number;
  weeksP50: number;
  weeksP80: number;
  confidence: Confidence;
};

// "These N tasks: when are they done?" Uses the person's own weekly throughput; same input always gives the same answer.
// null when there is nothing to forecast (no tasks) or too little history to forecast from.
export function forecastCompletion(ds: Dataset, person: Person, tasks: number, now: number, sims = 2000): Forecast | null {
  if (tasks <= 0) return null;
  const profile = capabilityProfile(ds, person, now);
  if (profile.confidence === "none") return null;
  const rand = mulberry32(hashSeed(`${person.id}:${tasks}:${Math.floor(now / DAY)}`));
  const results: number[] = [];
  for (let s = 0; s < sims; s++) {
    let done = 0;
    let weeks = 0;
    while (done < tasks && weeks < MAX_WEEKS) {
      const w = Math.max(0, drawWeek(profile, rand));
      if (done + w >= tasks) {
        weeks += w > 0 ? (tasks - done) / w : 1;
        done = tasks;
      } else {
        done += w;
        weeks += 1;
      }
    }
    results.push(weeks);
  }
  const at = (p: number) => percentile(results, p)!;
  const date = (weeks: number) => now + weeks * WEEK;
  return {
    tasks,
    p50: date(at(0.5)),
    p80: date(at(0.8)),
    p95: date(at(0.95)),
    weeksP50: round(at(0.5)),
    weeksP80: round(at(0.8)),
    confidence: profile.confidence,
  };
}

// "How much can they take on over the next N days?" Range of tasks completed, from the same resampling.
// null when there is too little history to say.
export function capacityOver(ds: Dataset, person: Person, days: number, now: number, sims = 2000) {
  const profile = capabilityProfile(ds, person, now);
  if (profile.confidence === "none") return null;
  const rand = mulberry32(hashSeed(`cap:${person.id}:${days}:${Math.floor(now / DAY)}`));
  const out: number[] = [];
  for (let s = 0; s < sims; s++) {
    let total = 0;
    for (let left = days / 7; left > 0; left -= 1) total += Math.max(0, drawWeek(profile, rand)) * Math.min(1, left);
    out.push(total);
  }
  return { days, low: round(percentile(out, 0.2)!), likely: round(percentile(out, 0.5)!), high: round(percentile(out, 0.8)!), confidence: profile.confidence };
}

// ---- what is going on ---------------------------------------------------------------------------------------------
//
// There is NO score, ranking or grade anywhere. People are not machines to be rated: the platform shows what each person
// did (tasks, commits, pull requests) and, where something is worth a conversation, says so in plain words.

export type Note = { key: string; text: string; tone: "info" | "attention" };

export type PersonCard = {
  person: Person;
  metrics: PersonMetrics;
  profile: CapabilityProfile;
  usesCode: boolean; // has commits or pull requests (a developer); designers and others work in the task tool only
  notes: Note[]; // what is going on, as plain facts
  completedDelta: number; // completed now vs the previous period
};

// The role says what is followed: developers through tasks and GitHub work, everyone else through tasks. Until a role is set,
// anyone with commits or pull requests is treated as a developer.
const hasCode = (ds: Dataset, person: Person) => (person.role ? person.role === "developer" : ds.commits.some((c) => c.personId === person.id) || ds.prs.some((p) => p.personId === person.id));

export function personCard(ds: Dataset, person: Person, now: number, days: number): PersonCard {
  const metrics = personMetrics(ds, person.id, now, days);
  const profile = capabilityProfile(ds, person, now);
  const usesCode = hasCode(ds, person);
  const cur = metrics.current;

  const notes: Note[] = [];
  const mine = ds.tasks.filter((t) => t.personId === person.id && !t.imported);
  const lastDone = Math.max(0, ...mine.filter((t) => t.doneAt !== undefined && t.doneAt <= now).map((t) => t.doneAt!));
  const lastCommit = Math.max(0, ...ds.commits.filter((x) => x.personId === person.id && x.at <= now).map((x) => x.at));
  const quietDays = Math.floor((now - Math.max(lastDone, lastCommit)) / DAY);
  if (cur.overdueOpen > 0) notes.push({ key: "overdue", tone: "attention", text: `${cur.overdueOpen} open task${cur.overdueOpen === 1 ? " is" : "s are"} past the due date.` });
  if (cur.openNow > 0 && cur.completed === 0 && profile.confidence !== "none") notes.push({ key: "nothing", tone: "attention", text: `Nothing finished in ${periodLabel(days)}, with ${cur.openNow} task${cur.openNow === 1 ? "" : "s"} open.` });
  else if (Math.max(lastDone, lastCommit) > 0 && quietDays >= 7 && cur.openNow > 0) notes.push({ key: "quiet", tone: "attention", text: `No finished task or commit for ${quietDays} days.` });
  const completedDelta = cur.completed - metrics.previous.completed;
  const comparable = days < ALL_DAYS; // "all time" has no period before it to compare with
  if (comparable && metrics.previous.completed >= 3 && completedDelta <= -Math.ceil(metrics.previous.completed / 2)) notes.push({ key: "down", tone: "attention", text: `${-completedDelta} fewer tasks finished than in the period before (${cur.completed} against ${metrics.previous.completed}).` });
  else if (comparable && completedDelta >= 3) notes.push({ key: "up", tone: "info", text: `${completedDelta} more tasks finished than in the period before (${cur.completed} against ${metrics.previous.completed}).` });
  if (usesCode && cur.prsOpenNow > 0) {
    const oldest = Math.max(...ds.prs.filter((p) => p.personId === person.id && !p.promotion && p.state === "open").map((p) => Math.floor((now - p.openedAt) / DAY)));
    notes.push({ key: "prs", tone: oldest >= 7 ? "attention" : "info", text: `${cur.prsOpenNow} pull request${cur.prsOpenNow === 1 ? " is" : "s are"} open${oldest >= 7 ? `, the oldest for ${oldest} days` : ""}.` });
  }
  return { person, metrics, profile, usesCode, notes, completedDelta };
}

// Everyone, in alphabetical order. The order says nothing about anyone.
export function analyzeTeam(ds: Dataset, now: number, days = 30): PersonCard[] {
  return ds.people.map((p) => personCard(ds, p, now, days)).sort((a, b) => a.person.name.localeCompare(b.person.name));
}
