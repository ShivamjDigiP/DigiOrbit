import { db } from "@/lib/db";
import { reportsOf } from "@/modules/identity/policy";
import { DAY } from "@/modules/kudos/org";
import { kudosReceived } from "@/modules/kudos/kudos";
import { lastRecognitions } from "@/modules/kudos/hr";
import { confirmedHighlights, pendingHighlights, winsOf } from "@/modules/kudos/recognition-read";
import type { EmployeeWeekDigest, ManagerMondayDigest } from "./types";

// Builds the two digests from FACTS and counts, in plain text and structured. No AI is used, so nothing can be invented: every number in
// `text` comes from `facts`. (When signals.getPersonFacts ships, `workCounts` is the one place to switch over to it.)
//   employee "Your week": Monday 00:00 UTC to now. Built on Friday afternoon and shown in the app.
//   manager Monday digest: the previous Monday to Sunday, plus what is waiting for the manager's review today.
// Weeks are UTC because the org has no time zone setting yet.
const THIN_ROLES = new Set(["bde", "hr", "ba", "manager"]);

export const weekStart = (now: number) => {
  const d = new Date(now);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return midnight - ((d.getUTCDay() + 6) % 7) * DAY; // Monday
};

const fmt = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}...` : s);

// tasks finished and PRs merged by the person's linked tool accounts in the period (the same tables the person page reads)
export function workCounts(ws: string, personId: string, from: number, to: number): { tasksDone: number; prsMerged: number } {
  const d = db();
  const tasks = d
    .prepare("SELECT COUNT(DISTINCT t.source || ':' || t.external_id) AS n FROM tasks t JOIN identities i ON i.id = t.identity_id WHERE t.workspace_id = ? AND i.person_id = ? AND t.done_at >= ? AND t.done_at <= ?")
    .get(ws, personId, from, to) as { n: number };
  const prs = d
    .prepare("SELECT COUNT(*) AS n FROM pull_requests p JOIN identities i ON i.id = p.identity_id WHERE p.workspace_id = ? AND i.person_id = ? AND p.merged_at >= ? AND p.merged_at <= ?")
    .get(ws, personId, from, to) as { n: number };
  return { tasksDone: tasks.n, prsMerged: prs.n };
}

const personRow = (ws: string, id: string) => db().prepare("SELECT id, name, role, active FROM people WHERE id = ? AND workspace_id = ?").get(id, ws) as { id: string; name: string; role: string | null; active: number } | undefined;

export function buildEmployeeWeek(ws: string, personId: string, now = Date.now()): EmployeeWeekDigest | null {
  const p = personRow(ws, personId);
  if (!p) return null;
  const periodStart = weekStart(now);
  const work = workCounts(ws, personId, periodStart, now);
  // the person always sees their own kudos, whatever their visibility (hidden ones never)
  const kudos = kudosReceived({ workspaceId: ws, personId, access: ["employee"], userId: "digest" }, personId, periodStart, now);
  const highlights = confirmedHighlights(ws, { personId, from: periodStart, to: now });
  const wins = winsOf(ws, { personId, from: periodStart, to: now });
  const facts = { ...work, kudosReceived: kudos.length, highlightsConfirmed: highlights.length, winsLogged: wins.length };
  const thin = !!p.role && THIN_ROLES.has(p.role);
  const noneYet = facts.tasksDone + facts.prsMerged + facts.kudosReceived + facts.highlightsConfirmed + facts.winsLogged === 0;
  const logWinPrompt = thin || noneYet;

  const sections: EmployeeWeekDigest["sections"] = [];
  const work_lines = [facts.tasksDone ? `${plural(facts.tasksDone, "task")} finished` : "", facts.prsMerged ? `${plural(facts.prsMerged, "pull request")} merged` : ""].filter(Boolean);
  if (work_lines.length) sections.push({ title: "Your work", lines: work_lines });
  if (highlights.length) sections.push({ title: "Recognised", lines: highlights.map((h) => h.text).filter(Boolean) });
  if (kudos.length) sections.push({ title: "Kudos for you", lines: kudos.map((k) => `${k.fromName}: ${k.message}`) });
  if (wins.length) sections.push({ title: "Wins you logged", lines: wins.map((w) => w.title).filter(Boolean) });
  if (logWinPrompt) sections.push({ title: "Log a win", lines: [thin ? "Your work does not always show up in the tools. Log what you did this week as a win, with a link as evidence." : "Nothing is recorded for this week yet. If you did something worth recognising, log it as a win."] });

  const periodLabel = `${fmt(periodStart)} to ${fmt(now)}`;
  const first = p.name.split(" ")[0] || "there";
  const text = [`Your week, ${periodLabel}`, `Hi ${first},`, ...sections.flatMap((s) => ["", `${s.title}:`, ...s.lines.map((l) => `- ${l}`)])].join("\n");
  return {
    kind: "employee_week", personId, personName: p.name, periodStart, periodEnd: now, periodLabel, facts, sections, text, generatedAt: now,
    kudos: kudos.map((k) => ({ fromName: k.fromName, message: k.message })), highlights: highlights.map((h) => h.text).filter(Boolean), wins: wins.map((w) => w.title).filter(Boolean), logWinPrompt,
  };
}

export function buildManagerMonday(ws: string, managerId: string, now = Date.now()): ManagerMondayDigest | null {
  const m = personRow(ws, managerId);
  if (!m) return null;
  const reportIds = [...reportsOf(ws, managerId)];
  const people = reportIds
    .map((id) => personRow(ws, id))
    .filter((p): p is NonNullable<typeof p> => !!p && p.active === 1)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id));
  if (!people.length) return null;

  const periodEnd = weekStart(now); // exclusive: the Monday just started
  const periodStart = periodEnd - 7 * DAY;
  const last = lastRecognitions(ws);
  const recognised = people.filter((p) => (last.get(p.id)?.at ?? 0) > now - 30 * DAY);
  const notRecognised = people.filter((p) => !recognised.includes(p)).map((p) => p.name);

  const mine = pendingHighlights(ws, now).filter((h) => h.reviewerPersonId === managerId);
  const waitingOver7 = mine.filter((h) => now - h.createdAt >= 7 * DAY).length;

  // messages only: what was said to the team last week, as this manager may see it (a private kudos to a report is theirs to read)
  const viewer = { workspaceId: ws, personId: managerId, access: ["employee", "manager"] as ("employee" | "manager")[], userId: "digest" };
  const kudosMessages = people.flatMap((p) => kudosReceived(viewer, p.id, periodStart, periodEnd - 1).map((k) => ({ toName: p.name, fromName: k.fromName, message: k.message, at: k.createdAt })))
    .sort((a, b) => a.toName.localeCompare(b.toName, undefined, { sensitivity: "base" }) || a.at - b.at)
    .map(({ at: _at, ...rest }) => rest);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const highlights = confirmedHighlights(ws, { personIds: people.map((p) => p.id), from: periodStart, to: periodEnd - 1 })
    .map((h) => ({ personName: nameOf.get(h.personId) ?? "Someone", text: h.text }))
    .filter((h) => h.text)
    .sort((a, b) => a.personName.localeCompare(b.personName, undefined, { sensitivity: "base" }));

  const facts = { people: people.length, recognisedThisMonth: recognised.length, reviewsWaiting: mine.length, reviewsWaitingOver7Days: waitingOver7 };
  const sections: ManagerMondayDigest["sections"] = [];
  const todo = [mine.length ? `${plural(mine.length, "highlight")} waiting for your review${waitingOver7 ? `, ${waitingOver7} for a week or more` : ""}` : ""].filter(Boolean);
  if (todo.length) sections.push({ title: "For you to review", lines: todo });
  sections.push({ title: "Recognised this month", lines: [`${recognised.length} of ${people.length} people`, ...(notRecognised.length ? [`Nothing recognised in the last month: ${notRecognised.join(", ")}`] : [])] });
  if (highlights.length) sections.push({ title: "Confirmed last week", lines: highlights.map((h) => `${h.personName}: ${short(h.text, 160)}`) });
  if (kudosMessages.length) sections.push({ title: "Kudos to your team last week", lines: kudosMessages.map((k) => `${k.toName}, from ${k.fromName}: ${k.message}`) });

  const periodLabel = `${fmt(periodStart)} to ${fmt(periodEnd - DAY)}`;
  const first = m.name.split(" ")[0] || "there";
  const text = [`Your team, ${periodLabel}`, `Hi ${first},`, ...sections.flatMap((s) => ["", `${s.title}:`, ...s.lines.map((l) => `- ${l}`)])].join("\n");
  return { kind: "manager_monday", personId: managerId, personName: m.name, periodStart, periodEnd, periodLabel, facts, sections, text, generatedAt: now, notRecognisedIn30Days: notRecognised, kudosMessages, highlights };
}
