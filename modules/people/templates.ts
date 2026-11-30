import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";

// Role templates: what each kind of job is followed through, stored as DATA so an admin can change it without code.
// people.role holds the template key. The built-in set is seeded per org on first use and can then be edited.

// The signals a template can show, in plain words. Each one is a count of real work with evidence behind it, never a score.
export const SIGNALS = {
  "tasks.finished": "Tasks finished",
  "tasks.on_time": "Finished on time",
  "tasks.open": "Open tasks",
  "code.commits": "Commits",
  "code.prs_merged": "Pull requests merged",
  "code.reviews": "Reviews given",
  "meetings.client": "Client meetings",
  "design.versions": "Design versions",
  "wins.logged": "Wins logged",
  "kudos.received": "Kudos received",
} as const;
export type SignalKey = keyof typeof SIGNALS;

export const SECTIONS = { summary: "Summary", tasks: "Tasks", code: "Code", projects: "Projects", activity: "Activity", recognition: "Recognition" } as const;
export type SectionKey = keyof typeof SECTIONS;

// signalLabels: this template's own names for signals ("Wins logged" -> "Deals closed"); a signal without one shows its default name.
export type SignalLabels = Partial<Record<SignalKey, string>>;
export type RoleTemplate = { id: string; key: string; label: string; description: string | null; signals: SignalKey[]; sections: SectionKey[]; highlightRules: string[]; builtin: boolean; signalLabels: SignalLabels };

type Seed = Omit<RoleTemplate, "id" | "builtin" | "signalLabels">;
const TASKS: SignalKey[] = ["tasks.finished", "tasks.on_time", "tasks.open"];
const RECOG: SignalKey[] = ["wins.logged", "kudos.received"];
export const BUILTIN_TEMPLATES: Seed[] = [
  { key: "developer", label: "Developer", description: "Followed through tasks and GitHub work.", signals: [...TASKS, "code.commits", "code.prs_merged", "code.reviews", ...RECOG], sections: ["summary", "tasks", "code", "projects", "activity", "recognition"], highlightRules: ["off_hours_fix", "cross_team_review", "review_load", "unblocked_someone"] },
  { key: "tl", label: "Team Lead", description: "Their own work plus reviews and unblocking the team.", signals: [...TASKS, "code.commits", "code.prs_merged", "code.reviews", ...RECOG], sections: ["summary", "tasks", "code", "projects", "activity", "recognition"], highlightRules: ["cross_team_review", "review_load", "unblocked_someone"] },
  { key: "manager", label: "Manager", description: "Followed through tasks; their team's recognition is their work too.", signals: [...TASKS, ...RECOG], sections: ["summary", "tasks", "projects", "activity", "recognition"], highlightRules: [] },
  { key: "ba", label: "Business Analyst", description: "Followed through tasks (requirements, stories) and client meetings.", signals: [...TASKS, "meetings.client", ...RECOG], sections: ["summary", "tasks", "projects", "activity", "recognition"], highlightRules: [] },
  { key: "bde", label: "Business Development", description: "Thin data in tools: wins and client meetings tell their story.", signals: ["meetings.client", ...RECOG, "tasks.finished"], sections: ["summary", "recognition", "tasks", "activity"], highlightRules: [] },
  { key: "hr", label: "HR", description: "Thin data in tools: wins and tasks tell their story.", signals: [...RECOG, "tasks.finished", "tasks.open"], sections: ["summary", "recognition", "tasks", "activity"], highlightRules: [] },
  { key: "designer", label: "UI/UX Designer", description: "Followed through tasks, and design files once Figma is connected.", signals: [...TASKS, "design.versions", ...RECOG], sections: ["summary", "tasks", "projects", "activity", "recognition"], highlightRules: [] },
  { key: "client_success", label: "Client-Success", description: "Followed through tasks and client meetings.", signals: [...TASKS, "meetings.client", ...RECOG], sections: ["summary", "tasks", "projects", "activity", "recognition"], highlightRules: [] },
];

type TemplateRow = { id: string; key: string; label: string; description: string | null; signals: string; sections: string; highlight_rules: string; builtin: number };
const rowOf = (r: TemplateRow, signalLabels: SignalLabels = {}): RoleTemplate => ({ id: r.id, key: r.key, label: r.label, description: r.description, signals: JSON.parse(r.signals), sections: JSON.parse(r.sections), highlightRules: JSON.parse(r.highlight_rules), builtin: !!r.builtin, signalLabels });

// Signal renames live in store_kv (one row per org, all templates), so no schema change is needed.
const LABELS_KEY = (workspaceId: string) => `role-template-signal-labels:${workspaceId}`;
function readLabels(workspaceId: string): Record<string, SignalLabels> {
  try {
    const r = db().prepare("SELECT value_json FROM store_kv WHERE key = ?").get(LABELS_KEY(workspaceId)) as { value_json: string } | undefined;
    const raw = r ? JSON.parse(r.value_json) : {};
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}
function writeLabels(workspaceId: string, all: Record<string, SignalLabels>) {
  const now = Date.now();
  db().prepare("INSERT INTO store_kv (key, user_key, value_json, expires_at, updated_at) VALUES (?, ?, ?, NULL, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at").run(LABELS_KEY(workspaceId), workspaceId, JSON.stringify(all), now);
}
// The name a template shows for a signal: its own rename, else the default.
export const signalLabelFor = (t: Pick<RoleTemplate, "signalLabels">, key: SignalKey): string => t.signalLabels[key] || SIGNALS[key];

export function ensureRoleTemplates(workspaceId: string) {
  const ins = db().prepare("INSERT OR IGNORE INTO role_templates (id, workspace_id, key, label, description, signals, sections, highlight_rules, builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)");
  const now = Date.now();
  for (const t of BUILTIN_TEMPLATES) ins.run(randomUUID(), workspaceId, t.key, t.label, t.description, JSON.stringify(t.signals), JSON.stringify(t.sections), JSON.stringify(t.highlightRules), now);
}

export function listRoleTemplates(workspaceId: string): RoleTemplate[] {
  ensureRoleTemplates(workspaceId);
  const order = new Map(BUILTIN_TEMPLATES.map((t, i) => [t.key, i]));
  const labels = readLabels(workspaceId);
  return (db().prepare("SELECT * FROM role_templates WHERE workspace_id = ?").all(workspaceId) as TemplateRow[])
    .map((r) => rowOf(r, labels[r.key] ?? {}))
    .sort((a, b) => (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99) || a.label.localeCompare(b.label));
}

export const templateKeys = (workspaceId: string) => new Set(listRoleTemplates(workspaceId).map((t) => t.key));

export function updateRoleTemplate(workspaceId: string, key: string, patch: { label?: string; description?: string | null; signals?: SignalKey[]; sections?: SectionKey[]; signalLabels?: Record<string, string | null> }): RoleTemplate | null {
  const t = listRoleTemplates(workspaceId).find((x) => x.key === key);
  if (!t) return null;
  const { signalLabels: labelPatch, ...rest } = patch;
  const next: RoleTemplate = { ...t, ...rest };
  if (labelPatch) {
    // a blank or null name clears the rename; unknown signal keys are ignored
    const merged: SignalLabels = { ...t.signalLabels };
    for (const [k, v] of Object.entries(labelPatch)) {
      if (!(k in SIGNALS)) continue;
      const name = typeof v === "string" ? v.trim() : "";
      if (name) merged[k as SignalKey] = name;
      else delete merged[k as SignalKey];
    }
    next.signalLabels = merged;
    const all = readLabels(workspaceId);
    all[key] = merged;
    writeLabels(workspaceId, all);
  }
  db().prepare("UPDATE role_templates SET label = ?, description = ?, signals = ?, sections = ? WHERE id = ? AND workspace_id = ?").run(next.label, next.description, JSON.stringify(next.signals), JSON.stringify(next.sections), t.id, workspaceId);
  return { ...next };
}

export function createRoleTemplate(workspaceId: string, input: { key: string; label: string; description?: string | null; signals: SignalKey[]; sections: SectionKey[] }): RoleTemplate {
  const id = randomUUID();
  db().prepare("INSERT INTO role_templates (id, workspace_id, key, label, description, signals, sections, highlight_rules, builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 0, ?)").run(id, workspaceId, input.key, input.label, input.description ?? null, JSON.stringify(input.signals), JSON.stringify(input.sections), Date.now());
  return { id, key: input.key, label: input.label, description: input.description ?? null, signals: input.signals, sections: input.sections, highlightRules: [], builtin: false, signalLabels: {} };
}
