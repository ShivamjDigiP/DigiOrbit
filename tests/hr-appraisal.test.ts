import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY, NOW, world, type Who, type World } from "./kudos-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

const OCT = (d: number) => Date.UTC(2026, 9, d, 12);
let W: World;
let hiddenId: string;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  W = await world();
  // Ella, October 2026
  W.addHighlight({ id: "h_ok", person: "ella", status: "confirmed", text: "Fixed the outage overnight", createdAt: OCT(3), reviewedAt: OCT(5), reviewer: "mike" });
  W.addHighlight({ id: "h_pending", person: "ella", status: "pending", text: "PENDING SECRET", createdAt: OCT(6), reviewer: "mike" });
  W.addHighlight({ id: "h_dismissed", person: "ella", status: "dismissed", text: "DISMISSED SECRET", createdAt: OCT(7), reviewedAt: OCT(8), reviewer: "mike" });
  W.addHighlight({ id: "h_sep", person: "ella", status: "confirmed", text: "Confirmed in September", createdAt: Date.UTC(2026, 8, 3), reviewedAt: Date.UTC(2026, 8, 5), reviewer: "mike" });
  W.addWin({ id: "w_oct", person: "ella", title: "Ran the client workshop", occurredOn: "2026-10-12", status: "acknowledged" });
  W.addWin({ id: "w_aug", person: "ella", title: "August win", occurredOn: "2026-08-12" });
  const k = (from: Who, message: string, visibility: string, at: number) =>
    W.mods.kudos.sendKudos(W.ctx(from) as any, { toPersonId: W.P.ella, message, visibility, valueTag: "teamwork" }, { now: at }).kudos.id;
  k("pete", "Last month's kudos", "org", Date.UTC(2026, 8, 20));
  k("pete", "Thanks for unblocking me", "org", OCT(10));
  k("dan", "=HYPERLINK(\"http://evil.example\",\"click\") great help", "org", OCT(11));
  k("pete", "A private thank you", "private", OCT(12));
  hiddenId = k("dan", "This one was hidden", "org", OCT(13));
  W.mods.kudos.hideKudos(W.ctx("hana") as any, hiddenId, "Not appropriate", OCT(14));
  // a decided nomination in October
  const cy = W.mods.cycles.createCycle(W.ctx("hana") as any, { kind: "spotlight", title: "October Spotlight" }, OCT(15));
  W.mods.cycles.nominate(W.ctx("mike") as any, cy.id, { nomineePersonId: W.P.ella, citation: "A great month" }, OCT(16));
  W.mods.cycles.closeCycle(W.ctx("hana") as any, cy.id, OCT(20));
  const nid = (W.mods.cycles.cycleDetail(W.ctx("hana") as any, cy.id, OCT(20)).nominations[0] as any).id;
  W.mods.cycles.shortlist(W.ctx("hana") as any, cy.id, { nominationIds: [nid], finalize: true }, OCT(21));
  W.mods.cycles.decide(W.ctx("hana") as any, cy.id, [{ nominationId: nid, outcome: "selected", note: "Well deserved" }], OCT(25));
});
afterEach(() => vi.useRealTimers());

const get = async (who: Who, person: Who, query = "from=2026-10-01&to=2026-10-31") => W.call((await W.route("hr/appraisal/[personId]")).GET, who, { params: { personId: W.P[person] }, query });

describe("appraisal export: who may read it", () => {
  it("the person, their chain, HR, leadership and admins; nobody else", async () => {
    for (const who of ["ella", "mike", "mona", "hana", "lea", "ada"] as Who[]) expect([who, (await get(who, "ella")).status]).toEqual([who, 200]);
    for (const who of ["pete", "dan", "zoe", "bob"] as Who[]) expect([who, (await get(who, "ella")).status]).toEqual([who, 403]);
  });
  it("another org's person is not reachable", async () => {
    expect((await get("hana", "bob")).status).toBe(403);
  });
});

describe("appraisal export: content", () => {
  it("returns only confirmed highlights inside the range, never pending or dismissed ones", async () => {
    const r = await get("hana", "ella");
    expect(r.json.highlights.map((h: any) => h.text)).toEqual(["Fixed the outage overnight"]);
    expect(r.json.highlights[0]).toMatchObject({ confirmedAt: OCT(5), reviewerName: "Mike Direct" });
    expect(r.text).not.toContain("SECRET");
    const all = await get("hana", "ella", "");
    expect(all.json.highlights.map((h: any) => h.text).sort()).toEqual(["Confirmed in September", "Fixed the outage overnight"]);
    expect(all.text).not.toContain("SECRET");
  });

  it("wins, kudos received and nominations for the range; the person's own page gets the same export as their manager", async () => {
    const hr = await get("hana", "ella");
    expect(hr.json.wins.map((w: any) => w.title)).toEqual(["Ran the client workshop"]);
    expect(hr.json.nominations).toMatchObject([{ cycleTitle: "October Spotlight", nominatedByName: "Mike Direct", outcome: "selected", outcomeNote: "Well deserved" }]);
    expect(hr.json.person).toMatchObject({ name: "Ella Self" });
    expect(hr.json.range).toEqual({ from: Date.UTC(2026, 9, 1), to: Date.UTC(2026, 9, 31) + DAY - 1 });
    const own = await get("ella", "ella");
    const mgr = await get("mike", "ella");
    const strip = (j: any) => ({ ...j, generatedAt: 0 });
    expect(strip(own.json)).toEqual(strip(mgr.json)); // the mirror rule: the same record, entry for entry
    expect(own.json.highlights).toEqual(mgr.json.highlights);
    expect(own.json.wins).toEqual(mgr.json.wins);
    expect(own.json.nominations).toEqual(mgr.json.nominations);
  });

  it("kudos follow their own visibility: HR does not read a private kudos, the person and their manager do, a hidden one is never included", async () => {
    const msgs = async (who: Who) => (await get(who, "ella")).json.kudosReceived.map((k: any) => k.message).sort();
    expect(await msgs("ella")).toHaveLength(3);
    expect(await msgs("mike")).toHaveLength(3);
    expect(await msgs("mona")).toHaveLength(2); // Mona manages Mike, not Ella's recipient line: the private one stays private
    expect(await msgs("hana")).toHaveLength(2);
    expect(await msgs("hana")).not.toContain("A private thank you");
    for (const who of ["ella", "mike", "hana"] as Who[]) expect(await msgs(who)).not.toContain("This one was hidden");
  });

  it("no scores, ranks or totals about the person are part of the export", async () => {
    const r = await get("hana", "ella");
    expect(Object.keys(r.json).sort()).toEqual(["generatedAt", "highlights", "kudosReceived", "nominations", "person", "range", "recognitionAvailable", "wins"]);
    expect(r.text).not.toMatch(/"(score|rank|rating|total|count|points)"/i);
  });

  it("is audited when someone other than the person reads it", async () => {
    await get("ella", "ella");
    expect(W.mods.audit.listAudit(W.ws).some((a) => a.action === "appraisal.export")).toBe(false);
    await get("hana", "ella");
    expect(W.mods.audit.listAudit(W.ws).find((a) => a.action === "appraisal.export")).toMatchObject({ actorUserId: "u_hana", subjectKind: "person", subjectId: W.P.ella });
  });
});

describe("appraisal export: CSV", () => {
  it("returns a downloadable CSV with one row per item and neutralises spreadsheet formulas", async () => {
    const r = await get("hana", "ella", "from=2026-10-01&to=2026-10-31&format=csv");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/csv");
    expect(r.headers.get("content-disposition")).toContain("recognition-ella-self.csv");
    const lines = r.text.trim().split("\r\n");
    expect(lines[0]).toBe("type,date,title_or_from,text,detail,links");
    expect(lines.filter((l) => l.startsWith("highlight,"))).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith("win,"))).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith("kudos,"))).toHaveLength(2);
    expect(lines.filter((l) => l.startsWith("nomination,"))).toHaveLength(1);
    expect(r.text).toContain("Nominated by Mike Direct");
    expect(r.text).not.toMatch(/,=HYPERLINK/); // the formula cell is prefixed with a quote
    expect(r.text).toContain("'=HYPERLINK");
    expect(r.text).not.toContain("A private thank you");
    expect(r.text).not.toContain("SECRET");
  });
  it("is refused to people who may not see the person, as CSV too", async () => {
    expect((await get("pete", "ella", "format=csv")).status).toBe(403);
  });
});
