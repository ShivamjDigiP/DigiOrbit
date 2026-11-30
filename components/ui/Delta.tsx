import { deltaText } from "./format";

// The only way to show a change: plain muted words, no arrow, no green or red.
export function Delta({ now, before, unit }: { now: number; before: number; unit: string }) {
  return <p className="text-small text-fg-muted">{deltaText(now, before, unit)}</p>;
}
