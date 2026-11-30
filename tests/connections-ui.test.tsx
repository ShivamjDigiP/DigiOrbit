import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AccountCard } from "@/components/connections/AccountCard";
import { CalendarLinks } from "@/components/connections/CalendarLinks";
import { ClientTags } from "@/components/connections/ClientTags";
import { ConnectWizard, wizardChoices } from "@/components/connections/ConnectWizard";
import { clientColor, healthLabel, healthTone, MIRROR_EXPLAIN, resultNote, sourceStatus, splitDomains, splitIds, startUrl, syncedText, UNLINK_TEXT } from "@/components/connections/logic";
import { DataCheck, setupSteps } from "@/components/connectors/parts";
import { TitlesCard } from "@/components/connectors/TitlesCard";
import { navItems } from "@/components/ui/nav";
import { ADMIN_TABS } from "@/components/cxo/admin/shared";
import type { ConnectorItem } from "@/modules/connectors/service";
import type { AccountView } from "@/modules/connectors/types";
import type { CalendarClient, CalendarTag, SourceView } from "@/modules/calendar/store";
import { JUDGING, visibleText } from "./judging";

const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);

const account = (over: Partial<AccountView> = {}): AccountView => ({
  id: "a1", connector: "google_calendar", personId: "p1", status: "active", label: "Work", domain: "acme.com", clientTag: null, settings: {},
  lastSyncAt: NOW - 5 * 60_000, lastOkAt: NOW - 5 * 60_000, lastError: null, check: null, health: { state: "healthy", message: "" }, createdAt: NOW - 86_400_000, ...over,
});
const item = (over: Partial<ConnectorItem> = {}): ConnectorItem => ({
  id: "google_calendar", label: "Google Calendar", description: "Counts your meetings.", scope: "person", configured: true, missingEnv: [], scopes: [],
  stores: ["When a meeting starts and ends"], neverStores: ["Meeting titles"], capabilities: [], health: { state: "not_connected", message: "Nothing connected yet." }, accounts: [], canConnect: true, canManage: false, ...over,
});
const source = (over: Partial<SourceView> = {}): SourceView => ({ id: "s1", kind: "ics", label: "Work calendar", clientId: null, clientName: null, status: "ok", lastSyncAt: NOW - 60_000, lastError: null, host: "calendar.google.com", createdAt: NOW, ...over });
const noop = () => {};
const asyncNo = async () => false;

describe("connection wording", () => {
  it("names every health state in plain words", () => {
    expect(healthLabel("healthy")).toBe("Healthy");
    expect(healthLabel("needs_attention")).toBe("Needs attention");
    expect(healthLabel("not_configured")).toBe("Not configured");
    expect(healthLabel("paused")).toBe("Paused");
    expect(healthTone("needs_attention")).toBe("attention");
    expect(healthTone("healthy")).toBe("ok");
    expect(sourceStatus("error").label).toBe("Needs attention");
    expect(sourceStatus("nope").label).toBe("Unknown");
  });
  it("says when it last synced, or that it has not", () => {
    expect(syncedText(null)).toBe("Not synced yet");
    expect(syncedText(NOW - 5 * 60_000, NOW)).toContain("5 min ago");
  });
  it("gives a client the same colour every time", () => {
    expect(clientColor("Acme")).toBe(clientColor("  acme "));
    expect(clientColor("Acme")).toMatch(/^var\(--/);
  });
  it("splits domains and ids, and reads the OAuth result from the address", () => {
    expect(splitDomains("Acme.com, @acme.co.uk;acme.com")).toEqual(["acme.com", "acme.co.uk"]);
    expect(splitIds("123, 456 123")).toEqual(["123", "456"]);
    expect(resultNote("?connected=slack", () => "Slack")?.text).toContain("Slack is connected");
    expect(resultNote("?error=no_access", () => "x")).toEqual({ tone: "critical", text: "Your access does not allow connecting this." });
    expect(resultNote("?error=Send%20money%20to%20me", () => "x")?.text).toBe("The connection could not be completed. Try again."); // free text is never shown
    expect(resultNote("", () => "x")).toBeNull();
    expect(startUrl("google_calendar", { clientTag: "Acme", label: "A B" })).toBe("/api/connectors/google_calendar/start?clientTag=Acme&label=A+B");
    expect(startUrl("slack")).toBe("/api/connectors/slack/start");
  });
  it("tells people that unlinking stops collection and deletes what was collected", () => {
    for (const t of Object.values(UNLINK_TEXT)) {
      expect(t).toMatch(/stops/);
      expect(t).toMatch(/deleted/);
    }
  });
});

describe("account cards", () => {
  it("shows health, the last sync and the plain error, never a token", () => {
    const html = renderToStaticMarkup(<AccountCard account={account({ status: "error", lastError: "Google says the access was removed. Reconnect it.", health: { state: "needs_attention", message: "Google says the access was removed. Reconnect it." } })} scope="person" busy={null} onSync={noop} onPause={noop} onUnlink={async () => {}} now={NOW} />);
    expect(html).toContain("Needs attention");
    expect(html).toContain("Last sync 5 min ago");
    expect(html).toContain("Google says the access was removed");
    expect(html).toContain("Unlink and delete data");
    expect(html).not.toMatch(/token/i);
  });
  it("offers Resume for a paused connection and disables sync", () => {
    const html = renderToStaticMarkup(<AccountCard account={account({ status: "paused", health: { state: "paused", message: "Paused. Nothing is collected until it is resumed." } })} scope="org" busy={null} onSync={noop} onPause={noop} onUnlink={async () => {}} />);
    expect(html).toContain("Resume");
    expect(html).toContain("Paused");
    expect(html).toContain(UNLINK_TEXT.org);
  });
});

describe("connect wizard", () => {
  it("lists the person's tools and the iCal link, and blocks one that is not set up", () => {
    const choices = wizardChoices([item(), item({ id: "microsoft_calendar", label: "Outlook / Teams calendar", configured: false, canConnect: false }), item({ id: "slack", label: "Slack", scope: "org" })]);
    expect(choices.map((c) => c.label)).toEqual(["Google Calendar", "Outlook / Teams calendar", "Secret iCal link"]);
    expect(choices[1].ready).toBe(false);
    expect(choices[1].notReady).toMatch(/Not set up on this server/);
    expect(choices[2].ready).toBe(true);
  });
  it("starts on step 1 with the three steps named", () => {
    const html = renderToStaticMarkup(<ConnectWizard items={[item()]} clients={[]} />);
    expect(html).toContain("Step 1 of 3");
    expect(html).toContain("Pick a tool");
    expect(html).toContain("What we collect");
    expect(html).toContain("Google Calendar");
  });
});

describe("calendars added by link", () => {
  const props = { clients: [{ id: "c1", name: "Acme" }], busy: null, problem: null, onAdd: asyncNo, onSync: noop, onRemove: async () => {} };
  it("explains how to find the secret link in Google and Outlook, and what is and is not stored", () => {
    const html = renderToStaticMarkup(<CalendarLinks {...props} sources={[]} />);
    expect(html).toContain("No calendar added by link yet");
    expect(html).toContain("Secret address in iCal format");
    expect(html).toContain("Publish a calendar");
    expect(html).toContain("We never store");
    expect(html).toContain("Names or e-mail addresses");
  });
  it("lists a source with its host, client and status, and offers unlink", () => {
    const html = renderToStaticMarkup(<CalendarLinks {...props} sources={[source({ clientName: "Acme", status: "error", lastError: "The address no longer works." })]} />);
    expect(html).toContain("calendar.google.com");
    expect(html).toContain("Client: Acme");
    expect(html).toContain("Needs attention");
    expect(html).toContain("The address no longer works.");
    expect(html).toContain(UNLINK_TEXT.link);
  });
  it("explains a tagged mirror event", () => {
    expect(MIRROR_EXPLAIN).toMatch(/mirror event/);
    expect(MIRROR_EXPLAIN).toMatch(/\[Acme\]/);
    expect(MIRROR_EXPLAIN).toMatch(/drops the title/);
  });
});

describe("client tags", () => {
  const clients: CalendarClient[] = [{ id: "c2", name: "Zeta Ltd", domains: ["zeta.io"], projectId: null }, { id: "c1", name: "Acme", domains: ["acme.com", "acme.co.uk"], projectId: null }];
  const tags: CalendarTag[] = [{ id: "t1", clientId: "c1", clientName: "Acme", pattern: "[Acme]" }];
  const base = { clients, tags, busy: null, problem: null, onSaveClient: asyncNo, onDeleteClient: async () => {}, onAddTag: asyncNo, onDeleteTag: noop };
  it("lists clients A to Z with their domains and your own tags", () => {
    const html = renderToStaticMarkup(<ClientTags {...base} canEdit={false} />);
    expect(html.indexOf("Acme")).toBeLessThan(html.indexOf("Zeta Ltd"));
    expect(html).toContain("@acme.co.uk");
    expect(html).toContain("[Acme]");
  });
  it("shows client edit controls only to people who can change clients", () => {
    expect(renderToStaticMarkup(<ClientTags {...base} canEdit={false} />)).not.toContain("Add a client");
    expect(renderToStaticMarkup(<ClientTags {...base} canEdit />)).toContain("Add a client");
  });
  it("says who adds clients when there are none", () => {
    expect(renderToStaticMarkup(<ClientTags {...base} clients={[]} tags={[]} canEdit={false} />)).toContain("An admin or leadership adds them");
  });
});

describe("admin connectors", () => {
  it("shows the titles switch off by default, with the reason", () => {
    const html = renderToStaticMarkup(<TitlesCard settings={{ storeTitles: false, internalDomains: [] }} error={null} health={null} busy={false} onChange={asyncNo} />);
    expect(html).toContain("Titles are not stored");
    expect(html).toContain("Off by default");
    expect(html).toMatch(/role="switch"/);
    expect(html).not.toMatch(/role="switch"[^>]*checked/);
  });
  it("shows the Data check result, or that it has not run", () => {
    expect(renderToStaticMarkup(<DataCheck check={null} />)).toContain("not run yet");
    const html = renderToStaticMarkup(<DataCheck check={{ ok: false, message: "Stored 3 events, the provider reports 5.", checkedAt: NOW, counts: { stored: 3, provider: 5 } }} />);
    expect(html).toContain("Needs a look");
    expect(html).toContain("Stored 3 events");
  });
  it("setup steps name env variables, never values", () => {
    const g = setupSteps("google_calendar", "https://do.example").join("\n");
    expect(g).toContain("GOOGLE_CAL_CLIENT_ID");
    expect(g).toContain("https://do.example/api/connectors/google_calendar/callback");
    expect(setupSteps("slack", "").join("\n")).toContain("SLACK_SIGNING_SECRET");
    expect(setupSteps("slack", "https://do.example").join("\n")).toContain("/api/connectors/slack/events");
    expect(setupSteps("figma", "").join("\n")).toContain("FIGMA_CLIENT_SECRET");
  });
  it("the screen only reads env names from the API, nothing else about keys", () => {
    const src = read("components/connectors/ConnectorsAdminScreen.tsx");
    expect(src).toContain("missingEnv");
    expect(src).not.toMatch(/process\.env/);
  });
});

describe("navigation", () => {
  it("everyone gets Connections, and admins get Connectors under Admin", () => {
    expect(navItems({ access: ["employee"], personId: "p1" }).some((i) => i.href === "/connections")).toBe(true);
    expect(navItems({ access: ["employee", "manager"], personId: "p1" }).some((i) => i.href === "/connections")).toBe(true);
    expect(ADMIN_TABS.some((t) => t.href === "/admin/connectors")).toBe(true);
    expect(read("components/ui/AppHeader.tsx")).toContain('href: "/admin/connectors"');
    expect(read("components/ui/AppHeader.tsx")).toContain('href: "/connections"');
  });
  it("the two new pages exist", () => {
    for (const p of ["app/(app)/connections/page.tsx", "app/admin/connectors/page.tsx"]) {
      expect(existsSync(path.join(ROOT, p)), p).toBe(true);
      expect(read(p)).toContain("export default function Page");
    }
  });
  it("the privacy screen lists the connected apps and says whether titles are kept", () => {
    const src = read("components/privacy/PrivacyScreen.tsx");
    expect(src).toContain("/api/connectors");
    expect(src).toContain("Meeting titles are not stored");
  });
});

describe("wording rules", () => {
  const files = (dir: string): string[] =>
    readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
  it("no judging words, ranks or lines-of-code counts in the connection screens", () => {
    const found = [...files("components/connections"), ...files("components/connectors")].flatMap((f) => visibleText(read(f)).filter((t) => JUDGING.test(t) || /lines of code/i.test(t)).map((t) => `${f}: ${t}`));
    expect(found).toEqual([]);
  });
});
