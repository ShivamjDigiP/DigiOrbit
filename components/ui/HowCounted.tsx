"use client";

import { IconButton } from "./Button";
import { Popover } from "./Popover";

export type HowCountedText = { counts: string; leavesOut: string; source: string };

// "How is this counted?": three plain lines, opened on click or Enter (not hover).
export function HowCounted({ metric, text }: { metric: string; text: HowCountedText }) {
  return (
    <Popover
      label={`How ${metric} is counted`}
      width={280}
      align="left"
      trigger={({ open, toggle, ref }) => (
        <IconButton ref={ref} icon="info" size="sm" label={`How ${metric} is counted`} aria-expanded={open} aria-haspopup="dialog" onClick={toggle} tooltip={false} className="-my-1" />
      )}
    >
      {() => (
        <dl className="space-y-3 text-small normal-case tracking-normal">
          {([["What it counts", text.counts], ["What it leaves out", text.leavesOut], ["Where it comes from", text.source]] as const).map(([k, v]) => (
            <div key={k}>
              <dt className="font-medium text-fg">{k}</dt>
              <dd className="mt-0.5 text-fg-muted">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </Popover>
  );
}
