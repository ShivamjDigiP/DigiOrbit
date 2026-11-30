import { has, type AccessCtx } from "@/modules/identity/access";
import { visiblePersonIds } from "@/modules/identity/policy";
import type { HighlightRow } from "./types";

// THE one place that decides who may read a highlight. Every read path (queue, person page, HR audit, AI tools, export)
// goes through highlightVisibility / canSeeHighlight; nothing else may look at highlight status to decide access.
//   confirmed         the person, their reporting chain, HR, leadership, admins (exactly who may view the person)
//   pending, snoozed  the reviewer (the one it was sent to, or the one it escalated to) and the HR audit view only
//   dismissed         the HR audit view only (D11): never the person, never their manager
// A highlight from another org is never visible.
type Shape = Pick<HighlightRow, "workspace_id" | "person_id" | "status" | "reviewer_person_id" | "original_reviewer_person_id">;

export class RecognitionError extends Error {
  constructor(message: string, public status: 400 | 403 | 404 = 400) {
    super(message);
  }
}

export function highlightVisibility(ctx: AccessCtx): (h: Shape) => boolean {
  let visible: Set<string> | "all" | null = null; // worked out once per request, only if a confirmed highlight is asked about
  const hr = has(ctx, "hr");
  return (h) => {
    if (h.workspace_id !== ctx.workspaceId) return false;
    if (h.status === "confirmed") {
      visible ??= visiblePersonIds(ctx);
      return visible === "all" || visible.has(h.person_id);
    }
    if (hr) return true; // the HR audit view sees pending, snoozed and dismissed
    if (h.status === "dismissed") return false;
    return !!ctx.personId && (ctx.personId === h.reviewer_person_id || ctx.personId === h.original_reviewer_person_id);
  };
}

export const canSeeHighlight = (ctx: AccessCtx, h: Shape) => highlightVisibility(ctx)(h);

// Who may confirm, edit, dismiss or snooze: the current reviewer or the one it started with, while it is still open.
export const canReviewHighlight = (ctx: AccessCtx, h: Shape) =>
  h.workspace_id === ctx.workspaceId && (h.status === "pending" || h.status === "snoozed") && !!ctx.personId && (ctx.personId === h.reviewer_person_id || ctx.personId === h.original_reviewer_person_id);

export const filterVisible = <T extends Shape>(ctx: AccessCtx, rows: T[]): T[] => rows.filter(highlightVisibility(ctx));

// HR-only views: the dismissed audit, the stale list, dismiss reasons per rule.
export function assertHr(ctx: AccessCtx) {
  if (!has(ctx, "hr")) throw new RecognitionError("This view is for HR.", 403);
}
