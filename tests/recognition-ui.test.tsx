import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { factValueText, howCountedOf, PersonFactsView, syncedText } from "@/components/cxo/PersonFacts";
import { AI_LABEL, HighlightCard } from "@/components/recognition/HighlightCard";
import { waitingText } from "@/components/recognition/HomeBlocks";
import { emptyWinForm, splitLinks, validateWin, winBody } from "@/components/recognition/win";
import type { Fact, PersonFacts } from "@/modules/signals/facts";
import type { QueueHighlight } from "@/modules/recognition/types";
import { JUDGING, visibleText } from "./judging";

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const fact = (over: Partial<Fact>): Fact => ({ key: "tasks.finished", label: "Tasks finished", value: 12, unit: "tasks", howCounted: "Tasks this person closed in the period.", evidence: [], exclusions: [], syncedAt: NOW - 5 * 60_000, ...over });
const facts = (over: Partial<PersonFacts> = {}): PersonFacts => ({
  personId: "p1", name: "Asha", roleKey: "developer", roleLabel: "Developer", period: { from: null, to: NOW, days: 0 },
  facts: [
    fact({ evidence: [{ label: "Fix login", url: "https://example.com/t/1" }], exclusions: [{ label: "tasks from a bulk import", count: 3 }] }),
    fact({ key: "code.reviews", label: "Reviews given", value: null, unit: "reviews", syncedAt: null }),
  ],
  sections: ["summary"], thinData: false, logYourWinsHint: false, syncedAt: NOW - 5 * 60_000, ...over,
});

describe("person facts", () => {
  it("shows a missing source as not collected yet, never as 0", () => {
    expect(factValueText(fact({ value: null }))).toBe("Not collected yet");
    expect(factValueText(fact({ value: 0 }))).toBe("0");
    const html = renderToStaticMarkup(<PersonFactsView facts={facts()} now={NOW} />);
    expect(html).toContain("Not collected yet");
  });

  it("links every number to its evidence, labels exclusions in place and stamps the sync", () => {
    const html = renderToStaticMarkup(<PersonFactsView facts={facts()} now={NOW} />);
    expect(html).toContain('href="https://example.com/t/1"');
    expect(html).toContain("3 tasks from a bulk import left out");
    expect(html).toContain("synced 5 min ago");
    expect(html).toContain("How tasks finished is counted");
  });

  it("explains how a fact was counted, what it leaves out and where it comes from", () => {
    const t = howCountedOf(fact({ exclusions: [{ label: "tasks from a bulk import", count: 3 }] }));
    expect(t.counts).toMatch(/closed/);
    expect(t.leavesOut).toBe("3 tasks from a bulk import");
    expect(howCountedOf(fact({ value: null, syncedAt: null })).source).toMatch(/not connected/);
    expect(syncedText(null)).toBe("not synced yet");
  });

  it("asks thin-data roles to log their wins, with a link only on your own page", () => {
    const thin = facts({ logYourWinsHint: true, thinData: true, roleKey: "bde" });
    expect(renderToStaticMarkup(<PersonFactsView facts={thin} now={NOW} />)).toContain("Log your wins");
    expect(renderToStaticMarkup(<PersonFactsView facts={thin} now={NOW} />)).not.toContain('href="/recognition"');
    expect(renderToStaticMarkup(<PersonFactsView facts={thin} mine now={NOW} />)).toContain('href="/recognition"');
    expect(renderToStaticMarkup(<PersonFactsView facts={facts()} now={NOW} />)).not.toContain("Log your wins");
  });
});

describe("log a win form", () => {
  const today = "2026-11-30";
  const ok = { ...emptyWinForm(today), title: "Shipped the export", links: "https://github.com/acme/app/pull/12" };

  it("requires evidence, a title and a real date, with the answer next to the field", () => {
    expect(validateWin(ok, today)).toEqual({});
    expect(validateWin({ ...ok, links: "" }, today).links).toMatch(/evidence/i);
    expect(validateWin({ ...ok, links: "not a link" }, today).links).toMatch(/https:\/\//);
    expect(validateWin({ ...ok, links: "http://insecure.example.com" }, today).links).toBeTruthy();
    expect(validateWin({ ...ok, title: "ab" }, today).title).toBeTruthy();
    expect(validateWin({ ...ok, occurredOn: "2026-12-05" }, today).occurredOn).toMatch(/future/);
    expect(validateWin({ ...ok, occurredOn: "" }, today).occurredOn).toBeTruthy();
  });

  it("builds the request body with trimmed, de-duplicated links", () => {
    expect(splitLinks("https://a.example.com/x\n https://a.example.com/x ,https://b.example.com/y")).toEqual(["https://a.example.com/x", "https://b.example.com/y"]);
    const b = winBody({ ...ok, title: "  Shipped   the export ", links: "https://a.example.com/x\nhttps://a.example.com/x" });
    expect(b.title).toBe("Shipped the export");
    expect(b.evidenceUrls).toEqual(["https://a.example.com/x"]);
    expect(b.feedOptIn).toBe(false);
  });
});

describe("review queue card", () => {
  const h: QueueHighlight = {
    id: "h1", person: { id: "p1", name: "Asha" }, ruleKey: "cross_team_review", ruleLabel: "Reviews in other teams' repositories", status: "pending",
    draftText: "Asha reviewed 4 pull requests in the payments repository this week.", finalText: null,
    evidence: { items: [{ label: "payments#12", url: "https://github.com/acme/payments/pull/12", at: NOW }], facts: { reviews: 4 } },
    occurredAt: NOW, createdAt: NOW, snoozedUntil: null, escalatedAt: null, stale: false, reviewer: null, dismissReason: null, aiDrafted: true,
  };
  it("labels AI drafts, shows evidence links and offers confirm, edit, dismiss and snooze", () => {
    const html = renderToStaticMarkup(<HighlightCard h={h} busy={false} onAct={async () => true} />);
    expect(html).toContain(AI_LABEL);
    expect(html).toContain('href="https://github.com/acme/payments/pull/12"');
    for (const b of [">Confirm<", ">Edit text<", ">Dismiss<", ">Snooze<"]) expect(html).toContain(b);
    expect(renderToStaticMarkup(<HighlightCard h={{ ...h, aiDrafted: false }} busy={false} onAct={async () => true} />)).not.toContain(AI_LABEL);
  });
});

describe("home blocks", () => {
  it("says what waits for a manager and says nothing when nothing waits", () => {
    expect(waitingText(3, 0)).toEqual(["3 highlights waiting for you"]);
    expect(waitingText(1, 2)).toEqual(["1 highlight waiting for you", "2 wins to acknowledge"]);
    expect(waitingText(0, 0)).toEqual([]);
  });
});

describe("wording", () => {
  it("has no judging words in the recognition screens", () => {
    const ROOT = path.resolve(__dirname, "..");
    const dir = path.join(ROOT, "components", "recognition");
    const sources = [...readdirSync(dir).map((n) => path.join(dir, n)), path.join(ROOT, "components", "cxo", "PersonFacts.tsx")];
    for (const f of sources) for (const t of visibleText(readFileSync(f, "utf8"))) expect(t, `${path.basename(f)}: ${t}`).not.toMatch(JUDGING);
  });
});
