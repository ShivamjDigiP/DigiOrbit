export type Note = { key: string; text: string; tone: "info" | "attention" };

// Plain facts. An amber dot marks something worth a look, never a grade.
export function Notes({ notes, limit }: { notes: Note[]; limit?: number }) {
  const list = limit ? notes.slice(0, limit) : notes;
  if (list.length === 0) return null;
  return (
    <ul className="space-y-2 text-body">
      {list.map((n) => (
        <li key={n.key} className="flex gap-2.5">
          <span className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ background: n.tone === "attention" ? "var(--amber)" : "var(--text-subtle)" }} aria-hidden />
          <span>{n.text}</span>
        </li>
      ))}
    </ul>
  );
}
