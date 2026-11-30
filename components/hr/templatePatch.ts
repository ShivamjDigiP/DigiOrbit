import type { RoleTemplate, SignalKey } from "@/modules/people/templates";

// The editor on /admin/templates builds its PATCH body here: only what changed, signals in the catalogue's order,
// and a blank rename puts the default name back (null).
export type TemplateDraft = { label: string; description: string; on: SignalKey[]; names: Partial<Record<SignalKey, string>> };

export const draftOf = (t: RoleTemplate): TemplateDraft => ({ label: t.label, description: t.description ?? "", on: [...t.signals], names: { ...t.signalLabels } });

export function templatePatch(t: RoleTemplate, d: TemplateDraft, catalogue: readonly SignalKey[]): Record<string, unknown> | null {
  const patch: Record<string, unknown> = { key: t.key };
  let changed = false;
  if (d.label.trim() && d.label.trim() !== t.label) {
    patch.label = d.label.trim();
    changed = true;
  }
  if (d.description.trim() !== (t.description ?? "")) {
    patch.description = d.description.trim() || null;
    changed = true;
  }
  const on = catalogue.filter((k) => d.on.includes(k));
  if (on.length !== t.signals.length || on.some((k) => !t.signals.includes(k))) {
    patch.signals = on;
    changed = true;
  }
  const names: Record<string, string | null> = {};
  for (const k of catalogue) {
    const now = (d.names[k] ?? "").trim();
    const before = (t.signalLabels[k] ?? "").trim();
    if (now !== before) names[k] = now || null;
  }
  if (Object.keys(names).length) {
    patch.signalLabels = names;
    changed = true;
  }
  return changed ? patch : null;
}
