import { connection } from "next/server";
import { z } from "zod";
import { requirePlatform } from "@/lib/platform/context";
import { withPlatform } from "@/lib/platform/guard";
import { canManageOrg } from "@/modules/identity/access";
import { audit } from "@/modules/audit";
import { listRoleTemplates, SECTIONS, SIGNALS, updateRoleTemplate, type SectionKey, type SignalKey } from "@/modules/people/templates";

const SIGNAL_KEYS = Object.keys(SIGNALS) as [SignalKey, ...SignalKey[]];
const SECTION_KEYS = Object.keys(SECTIONS) as [SectionKey, ...SectionKey[]];

// Every role template of the org, plus the catalogues an editor picks from. Any member may read them: a person page
// uses its template to order its sections. Only admins and leadership may change them (PUT).
async function list() {
  await connection();
  const ctx = requirePlatform();
  return Response.json({
    templates: listRoleTemplates(ctx.workspaceId),
    signals: Object.entries(SIGNALS).map(([key, label]) => ({ key, label })),
    sections: Object.entries(SECTIONS).map(([key, label]) => ({ key, label })),
    canManage: canManageOrg(ctx),
  });
}

const unique = <T,>(xs: T[]) => xs.length === new Set(xs).size;
const Body = z
  .object({
    key: z.string().trim().min(1).max(40),
    label: z.string().trim().min(1).max(60).optional(),
    description: z.string().trim().max(300).nullable().optional(),
    signals: z.array(z.enum(SIGNAL_KEYS)).max(SIGNAL_KEYS.length).refine(unique, "Each signal once").optional(),
    sections: z.array(z.enum(SECTION_KEYS)).min(1).max(SECTION_KEYS.length).refine(unique, "Each section once").optional(),
    // this template's own names for signals; "" or null puts the default name back
    signalLabels: z.partialRecord(z.enum(SIGNAL_KEYS), z.string().trim().max(60).nullable()).optional(),
  })
  .strict()
  .refine((b) => b.label !== undefined || b.description !== undefined || b.signals !== undefined || b.sections !== undefined || b.signalLabels !== undefined);

// Change one template: its label, description, which signals it shows and the order of the person page sections.
async function update(req: Request) {
  await connection();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Nothing valid to change. Pick signals and sections from the lists, each once." }, { status: 400 });
  const ctx = requirePlatform();
  const { key, ...patch } = parsed.data;
  if (patch.description === "") patch.description = null;
  const before = listRoleTemplates(ctx.workspaceId).find((t) => t.key === key);
  const template = updateRoleTemplate(ctx.workspaceId, key, patch);
  if (!before || !template) return Response.json({ error: "No such role template." }, { status: 404 });
  const changed: Record<string, unknown> = Object.fromEntries(Object.keys(patch).map((k) => [k, { from: before[k as keyof typeof patch], to: template[k as keyof typeof patch] }]));
  // signals switched on or off, in plain words for the audit log
  if (patch.signals) changed.signalsSwitched = { on: patch.signals.filter((s) => !before.signals.includes(s)), off: before.signals.filter((s) => !patch.signals!.includes(s)) };
  audit(ctx.workspaceId, ctx.userId, "role_template.update", { kind: "role_template", id: template.id }, { key, changed });
  return Response.json({ template });
}

export const GET = withPlatform(list);
export const PUT = withPlatform(update, { write: true });
export const PATCH = withPlatform(update, { write: true }); // same partial update as PUT
