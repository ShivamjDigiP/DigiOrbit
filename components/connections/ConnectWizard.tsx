"use client";

import { useState } from "react";
import type { ConnectorItem } from "@/modules/connectors/service";
import { buttonClass } from "@/components/ui/Button";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Icon } from "@/components/ui/Icon";
import { Pill } from "@/components/ui/Pill";
import { inputCls } from "@/components/cxo/ui";
import { Lists } from "./CalendarLinks";
import { LINK_NEVER, LINK_STORES, startUrl } from "./logic";

// Three steps: pick the tool, read what is collected and never collected, connect.
// Calendars added by link have their own form further down the page, so the last step points there.
export type WizardChoice = { id: string; label: string; description: string; stores: string[]; neverStores: string[]; ready: boolean; notReady?: string; oauth: boolean };

export function wizardChoices(items: ConnectorItem[]): WizardChoice[] {
  const oauth = items
    .filter((i) => i.scope === "person")
    .map<WizardChoice>((i) => ({
      id: i.id, label: i.label, description: i.description, stores: i.stores, neverStores: i.neverStores, oauth: true,
      ready: i.canConnect,
      notReady: i.configured ? "Your login is not linked to a person yet." : "Not set up on this server yet. Ask an admin to register the app.",
    }));
  return [
    ...oauth,
    { id: "link", label: "Secret iCal link", description: "Works with Google, Outlook and most other calendars. No sign-in with the provider needed.", stores: LINK_STORES, neverStores: LINK_NEVER, ready: true, oauth: false },
  ];
}

export function ConnectWizard({ items, clients }: { items: ConnectorItem[]; clients: { id: string; name: string }[] }) {
  const choices = wizardChoices(items);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [picked, setPicked] = useState<string | null>(null);
  const [client, setClient] = useState("");
  const [label, setLabel] = useState("");
  const choice = choices.find((c) => c.id === picked) ?? null;
  const clientName = clients.find((c) => c.id === client)?.name ?? "";

  const steps = ["Pick a tool", "What we collect", "Connect"];
  return (
    <Card title="Connect a tool" hint={`Step ${step} of 3`}>
      <ol className="mb-4 flex flex-wrap gap-2 text-small" aria-label="Steps">
        {steps.map((s, i) => (
          <li key={s} aria-current={step === i + 1 ? "step" : undefined} className={`rounded-full px-3 py-1 ${step === i + 1 ? "bg-surface-3 font-medium text-fg" : "text-fg-muted"}`}>{i + 1}. {s}</li>
        ))}
      </ol>

      {step === 1 && (
        <>
          <ul className="grid gap-3 md:grid-cols-3">
            {choices.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  aria-pressed={picked === c.id}
                  disabled={!c.ready}
                  onClick={() => setPicked(c.id)}
                  className={`ui-focus h-full w-full rounded-control border p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${picked === c.id ? "border-accent bg-surface-3" : "border-line bg-surface-2 hover:border-line-strong"}`}
                >
                  <span className="flex items-center gap-2 font-medium"><Icon name="calendar" size={16} />{c.label}</span>
                  <span className="mt-1 block text-small text-fg-muted">{c.description}</span>
                  {!c.ready && <span className="mt-2 block"><Pill tone="neutral" wrap>{c.notReady}</Pill></span>}
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-4"><Button variant="primary" iconRight="arrow-right" disabled={!choice} onClick={() => setStep(2)}>Next</Button></div>
        </>
      )}

      {step === 2 && choice && (
        <>
          <p className="mb-3 text-body text-fg-muted">Before you connect {choice.label}, this is everything DigiOrbit keeps from it. It never asks for more than this.</p>
          <div className="grid gap-3 md:grid-cols-2">
            <Lists title="We store" items={choice.stores} />
            <Lists title="We never store" items={choice.neverStores} muted />
          </div>
          <p className="mt-3 text-small text-fg-muted">You can unlink at any time. Collection stops right away and what was collected is deleted.</p>
          <div className="mt-4 flex gap-2">
            <Button variant="ghost" onClick={() => setStep(1)}>Back</Button>
            <Button variant="primary" iconRight="arrow-right" onClick={() => setStep(3)}>I understand, continue</Button>
          </div>
        </>
      )}

      {step === 3 && choice && (
        <>
          {choice.oauth ? (
            <div className="space-y-3">
              <p className="text-body text-fg-muted">You will sign in with the provider and come back here. Add a client only if this is the client&apos;s own account.</p>
              <div className="grid gap-3 md:grid-cols-2">
                <label className="block text-small text-fg-muted">
                  Name (only you see it)
                  <input maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} className={`${inputCls} mt-1`} />
                </label>
                <label className="block text-small text-fg-muted">
                  Client for every meeting in it (optional)
                  <select value={client} onChange={(e) => setClient(e.target.value)} className={`${inputCls} mt-1`}>
                    <option value="">No single client</option>
                    {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" onClick={() => setStep(2)}>Back</Button>
                <a href={startUrl(choice.id, { clientTag: clientName, label })} className={buttonClass("primary", "md")}>Connect {choice.label}</a>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-body text-fg-muted">Paste your secret calendar address in the form below, under Calendars added by link.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" onClick={() => setStep(2)}>Back</Button>
                <a href="#calendar-links" className={buttonClass("primary", "md")}>Go to the form</a>
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
