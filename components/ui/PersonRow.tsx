import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar } from "./Avatar";
import { Pill } from "./Pill";
import { byName } from "./people";

export type PersonFacts = { personId: string; name: string; facts: string[]; detail?: ReactNode };

// Groups facts by person: one row per person, A to Z. Never ordered by severity or count.
export function groupFacts(items: { personId: string; name: string; text: string }[]): PersonFacts[] {
  const map = new Map<string, PersonFacts>();
  for (const i of items) {
    const row = map.get(i.personId) ?? { personId: i.personId, name: i.name, facts: [] };
    if (!row.facts.includes(i.text)) row.facts.push(i.text);
    map.set(i.personId, row);
  }
  return [...map.values()].sort((a, b) => byName(a.name, b.name) || a.personId.localeCompare(b.personId));
}

// A "Worth a look" row: avatar, name, then a pill per fact.
export function PersonRow({ person, href }: { person: PersonFacts; href: string }) {
  return (
    <li className="flex items-start gap-3">
      <Avatar name={person.name} id={person.personId} size={32} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link href={href} className="ui-focus rounded-[var(--radius-xs)] text-body font-medium text-fg hover:underline">
            {person.name}
          </Link>
          {person.facts.map((f) => (
            <Pill key={f} tone="attention" wrap>{f}</Pill>
          ))}
        </div>
        {person.detail && <p className="mt-1 text-small text-fg-muted">{person.detail}</p>}
      </div>
    </li>
  );
}
