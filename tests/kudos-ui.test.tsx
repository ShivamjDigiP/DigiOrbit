import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { capRatio, moneyText, monthText } from "@/components/hr/aiUsage";
import { appraisalUrl, canSeeHr, inWindow, lastText, validRange } from "@/components/hr/logic";
import { HrScreen } from "@/components/hr/HrScreen";
import { draftOf, templatePatch } from "@/components/hr/templatePatch";
import { allowanceText, cycleActions, endOfDay, kudosProblem, limitsText, parseUrls, recipientsFor, safeHref, VISIBILITY_OPTIONS } from "@/components/kudos/logic";
import { NominationsScreen } from "@/components/kudos/NominationsScreen";
import { PrivacyScreen } from "@/components/privacy/PrivacyScreen";
import { ADMIN_TABS } from "@/components/cxo/admin/shared";
import { SIGNALS, type RoleTemplate, type SignalKey } from "@/modules/people/templates";
import type { CoveragePerson } from "@/modules/kudos/types";
import { JUDGING, visibleText } from "./judging";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const person = (name: string, nothingIn: CoveragePerson["nothingIn"]): CoveragePerson => ({ personId: name, name, role: null, team: null, lastRecognisedAt: null, lastSource: null, nothingIn, reason: null });

describe("kudos form rules", () => {
  it("lists recipients A to Z and searches by name or team", () => {
    const list = [{ id: "3", name: "zoe", team: "Web" }, { id: "1", name: "Asha", team: "Data" }, { id: "2", name: "émile", team: "Web" }];
    expect(recipientsFor(list, "").map((p) => p.name)).toEqual(["Asha", "émile", "zoe"]);
    expect(recipientsFor(list, "web").map((p) => p.name)).toEqual(["émile", "zoe"]);
    expect(recipientsFor(list, "ash").map((p) => p.id)).toEqual(["1"]);
  });

  it("shows the allowance as 'N left this week' and explains the limits", () => {
    expect(allowanceText({ remainingThisWeek: 3 })).toBe("3 left this week");
    expect(allowanceText({ remainingThisWeek: 0 })).toBe("None left this week");
    expect(allowanceText(null)).toMatch(/Link your account/);
    expect(limitsText({ weeklyLimit: 5, perPersonLimit: 2 })).toMatch(/5 kudos in any 7 days.*at most 2 to the same person/);
  });

  it("catches an empty form before it is sent (the server checks again)", () => {
    expect(kudosProblem({ toPersonId: "", message: "Thanks", remaining: 3 })).toMatch(/Pick who/);
    expect(kudosProblem({ toPersonId: "p", message: "  ", remaining: 3 })).toMatch(/Say what/);
    expect(kudosProblem({ toPersonId: "p", message: "x".repeat(281), remaining: 3 })).toMatch(/280/);
    expect(kudosProblem({ toPersonId: "p", message: "Thanks", remaining: 0 })).toMatch(/no kudos left/);
    expect(kudosProblem({ toPersonId: "p", message: "Thanks for the careful review", remaining: 1 })).toBeNull();
  });

  it("offers org, team and private, each explained", () => {
    expect(VISIBILITY_OPTIONS.map((o) => o.value)).toEqual(["org", "team", "private"]);
    expect(VISIBILITY_OPTIONS.every((o) => o.help.length > 10)).toBe(true);
  });

  it("accepts only http and https links", () => {
    expect(parseUrls("https://a.example/x\njavascript:alert(1), http://b.example")).toEqual({ urls: ["https://a.example/x", "http://b.example"], bad: ["javascript:alert(1)"] });
    expect(safeHref("javascript:alert(1)")).toBeUndefined();
    expect(safeHref("https://a.example")).toBe("https://a.example");
    expect(endOfDay("2026-12-31")).toBeGreaterThan(Date.UTC(2026, 11, 30));
    expect(endOfDay("nope")).toBeNull();
  });
});

describe("nomination cycle actions follow the stage and the role", () => {
  const base = { canManage: false, isPanel: false, mine: null };
  it("a nominator with allowance can nominate only while open", () => {
    const mine = { made: 1, remaining: 1, canNominate: true };
    expect(cycleActions({ ...base, status: "open", mine }).nominate).toBe(true);
    expect(cycleActions({ ...base, status: "open", mine: { ...mine, remaining: 0 } }).nominate).toBe(false);
    expect(cycleActions({ ...base, status: "closed", mine }).nominate).toBe(false);
  });
  it("the panel shortlists while closed but only HR makes it final", () => {
    const panel = cycleActions({ ...base, status: "closed", isPanel: true });
    expect(panel.shortlist).toBe(true);
    expect(panel.finalize).toBe(false);
    const hr = cycleActions({ ...base, status: "closed", canManage: true });
    expect(hr.finalize).toBe(true);
  });
  it("only HR announces outcomes, after the shortlist is final", () => {
    expect(cycleActions({ ...base, status: "shortlisted", canManage: true }).decide).toBe(true);
    expect(cycleActions({ ...base, status: "shortlisted", isPanel: true }).decide).toBe(false);
    expect(cycleActions({ ...base, status: "decided", canManage: true }).decide).toBe(false);
  });
  it("a plain viewer can do nothing", () => {
    for (const status of ["open", "closed", "shortlisted", "decided"] as const) {
      expect(Object.values(cycleActions({ ...base, status })).some(Boolean)).toBe(false);
    }
  });
});

describe("HR views", () => {
  const people = [person("Zed", 90), person("Asha", null), person("Mia", 30), person("Bob", 60)];
  it("lists every person A to Z when nothing is filtered", () => {
    expect(inWindow(people, "all").map((p) => p.name)).toEqual(["Asha", "Bob", "Mia", "Zed"]);
  });
  it("30, 60 and 90 day filters nest and stay A to Z", () => {
    expect(inWindow(people, 30).map((p) => p.name)).toEqual(["Bob", "Mia", "Zed"]);
    expect(inWindow(people, 60).map((p) => p.name)).toEqual(["Bob", "Zed"]);
    expect(inWindow(people, 90).map((p) => p.name)).toEqual(["Zed"]);
  });
  it("only HR, leadership and org admins see the HR page", () => {
    expect(canSeeHr(["employee"])).toBe(false);
    expect(canSeeHr(["employee", "manager"])).toBe(false);
    expect(canSeeHr(["employee", "hr"])).toBe(true);
    expect(canSeeHr(["employee", "leadership"])).toBe(true);
    expect(canSeeHr(["employee", "org_admin"])).toBe(true);
  });
  it("says what is on record, neutrally", () => {
    const f = () => "3 Nov 2026";
    expect(lastText({ lastRecognisedAt: null, lastSource: null }, f)).toBe("Nothing on record yet");
    expect(lastText({ lastRecognisedAt: 1, lastSource: "kudos" }, f)).toBe("3 Nov 2026 (kudos)");
  });
  it("builds the appraisal export link with the chosen dates", () => {
    expect(appraisalUrl("p 1", "2026-01-01", "2026-06-30", "csv")).toBe("/api/hr/appraisal/p%201?format=csv&from=2026-01-01&to=2026-06-30");
    expect(appraisalUrl("p", "", "", "json")).toBe("/api/hr/appraisal/p?format=json");
    expect(validRange("2026-06-30", "2026-01-01")).toBe(false);
    expect(validRange("", "2026-01-01")).toBe(true);
  });
  it("a screen with no sign-in yet shows a skeleton, not the HR data", () => {
    const html = renderToStaticMarkup(<HrScreen />);
    expect(html).toContain("HR");
    expect(html).not.toContain("Coverage");
  });
});

describe("templates editor", () => {
  const t: RoleTemplate = { id: "1", key: "bde", label: "Business Development", description: null, signals: ["meetings.client", "wins.logged"], sections: ["summary"], highlightRules: [], builtin: true, signalLabels: { "wins.logged": "Deals closed" } };
  const catalogue = Object.keys(SIGNALS) as SignalKey[];

  it("sends nothing when nothing changed", () => {
    expect(templatePatch(t, draftOf(t), catalogue)).toBeNull();
  });
  it("sends the signals switched on, in catalogue order", () => {
    const d = draftOf(t);
    d.on = ["wins.logged", "tasks.finished", "meetings.client"];
    expect(templatePatch(t, d, catalogue)).toEqual({ key: "bde", signals: ["tasks.finished", "meetings.client", "wins.logged"] });
  });
  it("sends renames, and null to put the default name back", () => {
    const d = draftOf(t);
    d.names = { "wins.logged": "  ", "meetings.client": "Prospect calls" };
    expect(templatePatch(t, d, catalogue)).toEqual({ key: "bde", signalLabels: { "meetings.client": "Prospect calls", "wins.logged": null } });
  });
  it("keeps the admin tabs for templates and AI usage", () => {
    expect(ADMIN_TABS.map((x) => x.href)).toEqual(expect.arrayContaining(["/admin/templates", "/admin/ai"]));
  });
});

describe("AI usage wording", () => {
  it("formats money so a small spend never reads as nothing", () => {
    expect(moneyText(0)).toBe("$0.00");
    expect(moneyText(0.004)).toBe("under $0.01");
    expect(moneyText(1.239)).toBe("$1.24");
    expect(monthText("2026-11")).toBe("November 2026");
  });
  it("keeps the budget bar between empty and full", () => {
    expect(capRatio({ capUsd: 5, spentUsd: 1 })).toBeCloseTo(0.2);
    expect(capRatio({ capUsd: 5, spentUsd: 9 })).toBe(1);
    expect(capRatio({ capUsd: 0, spentUsd: 0 })).toBe(1);
  });
});

describe("screens and pages", () => {
  it("privacy shows the download button while the list loads", () => {
    const html = renderToStaticMarkup(<PrivacyScreen />);
    expect(html).toContain("Download my data");
  });
  it("nominations shows a skeleton before the list arrives", () => {
    expect(renderToStaticMarkup(<NominationsScreen />)).toContain("Nominations");
  });
  it("every fixed page path exists", () => {
    for (const p of ["app/(app)/kudos/page.tsx", "app/(app)/nominations/page.tsx", "app/(app)/hr/page.tsx", "app/(app)/privacy/page.tsx", "app/admin/templates/page.tsx", "app/admin/ai/page.tsx"]) {
      expect(read(p)).toContain("export default function Page");
    }
  });
  it("none of the new screens uses a judging word, a rank or a lines-of-code count", () => {
    const files = ["components/kudos/KudosScreen.tsx", "components/kudos/GiveKudos.tsx", "components/kudos/KudosFeed.tsx", "components/kudos/DigestView.tsx", "components/kudos/NominationsScreen.tsx", "components/kudos/CycleDetail.tsx", "components/kudos/NominatedBy.tsx", "components/kudos/logic.ts", "components/hr/HrScreen.tsx", "components/hr/logic.ts", "components/hr/AiUsageScreen.tsx", "components/privacy/PrivacyScreen.tsx", "components/cxo/admin/TemplatesScreen.tsx"];
    const found = files.flatMap((f) => visibleText(read(f)).filter((t) => JUDGING.test(t) || /lines of code|\bLOC\b|leaderboard|\btop \d/i.test(t)).map((t) => `${f}: ${t}`));
    expect(found).toEqual([]);
  });
  it("people tables on the HR page are A to Z only: no sortable count column", () => {
    const src = read("components/hr/HrScreen.tsx");
    expect(src.match(/rowsArePeople/g)?.length).toBeGreaterThanOrEqual(2);
    expect(src).not.toMatch(/numeric: true,[^}]*sortValue/);
  });
});
