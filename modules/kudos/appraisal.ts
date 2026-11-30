import { db } from "@/lib/db";
import { audit } from "@/modules/audit";
import type { AccessCtx } from "@/modules/identity/access";
import { assertCanViewPerson } from "@/modules/identity/policy";
import { kudosReceived } from "./kudos";
import { nominatedBy } from "./cycles";
import { personNames } from "./org";
import { confirmedHighlights, hasHighlights, hasWins, winsOf } from "./recognition-read";
import type { AppraisalResponse } from "./types";

// A person's recognition for a date range: confirmed highlights, wins, kudos received and nominations. Visible to the person, their
// reporting chain, HR, leadership and admins (assertCanViewPerson, the same rule as the person page). Kudos follow their own visibility
// (a private kudos is not shown to HR), unconfirmed or dismissed highlights are never included, and no totals or comparisons are made.
export function appraisal(ctx: AccessCtx, personId: string, range: { from?: number | null; to?: number | null }, now = Date.now()): AppraisalResponse {
  assertCanViewPerson(ctx, personId);
  const ws = ctx.workspaceId;
  const from = range.from ?? 0;
  const to = range.to ?? now;
  const p = db().prepare("SELECT id, name, role FROM people WHERE id = ? AND workspace_id = ?").get(personId, ws) as { id: string; name: string; role: string | null };

  const hl = confirmedHighlights(ws, { personId, from, to });
  const rn = personNames(ws, hl.flatMap((h) => (h.reviewerPersonId ? [h.reviewerPersonId] : [])));
  const res: AppraisalResponse = {
    person: { id: p.id, name: p.name, role: p.role },
    range: { from, to },
    highlights: hl.map((h) => ({ id: h.id, text: h.text, confirmedAt: h.at, reviewerName: h.reviewerPersonId ? rn.get(h.reviewerPersonId) ?? null : null })),
    wins: winsOf(ws, { personId, from, to }).map((w) => ({ id: w.id, title: w.title, description: w.description, evidenceUrls: w.evidenceUrls, occurredAt: w.at, status: w.status })),
    kudosReceived: kudosReceived(ctx, personId, from, to).map((k) => ({ id: k.id, fromName: k.fromName, message: k.message, valueTag: k.valueTag, evidenceUrls: k.evidenceUrls, createdAt: k.createdAt })),
    nominations: nominatedBy(ctx, personId, { from, to }),
    recognitionAvailable: hasHighlights() || hasWins(),
    generatedAt: now,
  };
  if (ctx.personId !== personId) audit(ws, ctx.userId, "appraisal.export", { kind: "person", id: personId }, { from, to }, now);
  return res;
}

// One cell of a CSV. Cells that start with = + - @ are prefixed so a spreadsheet never runs them as a formula.
const cell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const day = (ms: number | null) => (ms === null ? "" : new Date(ms).toISOString().slice(0, 10));

export function appraisalCsv(a: AppraisalResponse): string {
  const header = ["type", "date", "title_or_from", "text", "detail", "links"];
  const rows: unknown[][] = [
    ...a.highlights.map((h) => ["highlight", day(h.confirmedAt), h.reviewerName ? `confirmed by ${h.reviewerName}` : "", h.text, "", ""]),
    ...a.wins.map((w) => ["win", day(w.occurredAt), w.title, w.description ?? "", w.status ?? "", w.evidenceUrls.join(" ")]),
    ...a.kudosReceived.map((k) => ["kudos", day(k.createdAt), k.fromName, k.message, k.valueTag ?? "", k.evidenceUrls.join(" ")]),
    ...a.nominations.map((n) => ["nomination", day(n.decidedAt), `Nominated by ${n.nominatedByName}`, n.citation, [n.cycleTitle, n.outcome?.replace("_", " ")].filter(Boolean).join(" - "), n.evidenceUrls.join(" ")]),
  ];
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
