import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, world, type Who, type World } from "./kudos-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

let W: World;
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  W = await world();
});
afterEach(() => vi.useRealTimers());

const c = (who: Who) => W.ctx(who) as any;
const fails = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return { status: (e as any).status as number, code: (e as any).code as string | undefined };
  }
  return null;
};

function openCycle(extra: Record<string, unknown> = {}) {
  return W.mods.cycles.createCycle(c("hana"), { kind: "spotlight", title: "November Spotlight", periodLabel: "Nov 2026", ...extra }, NOW);
}
const nom = (cycleId: string, who: Who, nominee: Who, citation = "Carried the release when it mattered") => W.mods.cycles.nominate(c(who), cycleId, { nomineePersonId: W.P[nominee], citation, evidenceUrls: ["https://example.com/pr/1"] }, NOW);

describe("running a cycle", () => {
  it("HR, leadership and admins open a cycle; managers and employees cannot", () => {
    for (const who of ["ella", "mike", "mona"] as Who[]) expect(fails(() => W.mods.cycles.createCycle(c(who), { kind: "spotlight", title: "X" }, NOW))).toMatchObject({ status: 403 });
    for (const who of ["hana", "lea", "ada"] as Who[]) expect(W.mods.cycles.createCycle(c(who), { kind: "orbit", title: "Q4 Orbit Award" }, NOW)).toMatchObject({ status: "open", kind: "orbit", maxPerNominator: 2, canManage: true });
    expect(fails(() => W.mods.cycles.createCycle(c("hana"), { kind: "weekly", title: "X" }, NOW))).toMatchObject({ status: 400 });
    expect(fails(() => W.mods.cycles.createCycle(c("hana"), { kind: "spotlight", title: "" }, NOW))).toMatchObject({ status: 400 });
    expect(fails(() => W.mods.cycles.createCycle(c("hana"), { kind: "spotlight", title: "X", maxPerNominator: 0 }, NOW))).toMatchObject({ status: 400 });
  });

  it("nominating: managers only, people they may see, not themselves, citation required, at most N each, once per nominee", () => {
    const cy = openCycle();
    expect(fails(() => nom(cy.id, "ella", "pete"))).toMatchObject({ status: 403 }); // an employee
    expect(fails(() => nom(cy.id, "mike", "zoe"))).toMatchObject({ status: 403 }); // not in Mike's chain
    expect(fails(() => nom(cy.id, "mike", "mike"))).toMatchObject({ status: 400, code: "self_nomination" });
    expect(fails(() => nom(cy.id, "mike", "ella", "  "))).toMatchObject({ status: 400, code: "citation_required" });
    expect(fails(() => nom(cy.id, "mike", "ian"))).toMatchObject({ status: 403 }); // inactive
    expect(fails(() => nom(cy.id, "mike", "bob"))).toMatchObject({ status: 403 }); // other org
    expect(nom(cy.id, "mike", "ella")).toMatchObject({ own: true, nomineeName: "Ella Self" });
    expect(fails(() => nom(cy.id, "mike", "ella"))).toMatchObject({ status: 409, code: "duplicate_nomination" });
    expect(nom(cy.id, "mona", "mike")).toBeTruthy();
    expect(nom(cy.id, "mona", "ella")).toBeTruthy();
    expect(fails(() => nom(cy.id, "mona", "dan"))).toMatchObject({ status: 429, code: "nomination_limit" });
    expect(W.mods.cycles.listCycles(c("mona"), NOW).cycles[0].mine).toEqual({ made: 2, remaining: 0, canNominate: false });
    expect(W.mods.cycles.listCycles(c("ella"), NOW).cycles[0].mine).toBeNull(); // employees are not shown a nominate button
  });

  it("nominations stop when the cycle is closed or its closing time has passed", () => {
    const timed = openCycle({ closesAt: NOW + 1000 });
    expect(W.mods.cycles.nominate(c("mike"), timed.id, { nomineePersonId: W.P.ella, citation: "On time" }, NOW)).toBeTruthy();
    expect(fails(() => W.mods.cycles.nominate(c("mike"), timed.id, { nomineePersonId: W.P.pete, citation: "Late" }, NOW + 5000))).toMatchObject({ status: 409, code: "cycle_closed" });
    const cy = openCycle();
    W.mods.cycles.closeCycle(c("hana"), cy.id, NOW);
    expect(fails(() => nom(cy.id, "mike", "pete"))).toMatchObject({ status: 409, code: "cycle_closed" });
    expect(fails(() => W.mods.cycles.closeCycle(c("hana"), cy.id, NOW))).toMatchObject({ status: 409 });
    expect(fails(() => W.mods.cycles.closeCycle(c("mike"), cy.id, NOW))).toMatchObject({ status: 403 });
  });

  it("the whole flow: blind panel first, names revealed only after the shortlist is final, outcomes, and every nominee keeps a Nominated by entry", () => {
    const cy = openCycle();
    W.mods.cycles.setPanel(c("hana"), cy.id, [W.P.mona, W.P.lea], NOW);
    const nEllaByMike = nom(cy.id, "mike", "ella", "Led the migration without a single rollback");
    const nPeteByMike = nom(cy.id, "mike", "pete", "Mentored two new joiners through their first month");
    const nMikeByMona = nom(cy.id, "mona", "mike", "Kept the team steady through the reorganisation");

    // while open nobody sees nominations, only counts for those who run the cycle
    expect(W.mods.cycles.cycleDetail(c("hana"), cy.id, NOW).nominations).toEqual([]);
    expect(W.mods.cycles.cycleDetail(c("hana"), cy.id, NOW).cycle.nominationCount).toBe(3);
    expect(W.mods.cycles.cycleDetail(c("ella"), cy.id, NOW).cycle.nominationCount).toBeNull();

    W.mods.cycles.closeCycle(c("hana"), cy.id, NOW);

    // BLIND: panel, HR and leadership see citation and evidence with no nominee and no nominator
    for (const who of ["mona", "lea", "hana", "ada"] as Who[]) {
      const d = W.mods.cycles.cycleDetail(c(who), cy.id, NOW);
      expect(d.nominations).toHaveLength(3);
      expect(d.nominations.every((n) => n.blind)).toBe(true);
      const text = JSON.stringify(d.nominations);
      for (const secret of ["Ella", "Pete", "Mike", "Mona", "p_ella", "p_pete", "p_mike", "p_mona", "nominee", "nominator"]) expect(text).not.toContain(secret);
      expect(text).toContain("Led the migration");
    }
    // a nominator who is not on the panel sees only their own submissions; an employee sees nothing
    const mikeView = W.mods.cycles.cycleDetail(c("mike"), cy.id, NOW);
    expect(mikeView.nominations).toEqual([]);
    expect(mikeView.mine.map((n) => n.nomineeName).sort()).toEqual(["Ella Self", "Pete Peer"]);
    expect(W.mods.cycles.cycleDetail(c("ella"), cy.id, NOW)).toMatchObject({ nominations: [], mine: [], panel: null });
    // the blind order does not follow submission order or names
    const labels = W.mods.cycles.cycleDetail(c("hana"), cy.id, NOW).nominations.map((n: any) => n.label);
    expect(labels).toEqual(["Nomination 1", "Nomination 2", "Nomination 3"]);

    // shortlisting: the panel and HR may pick; employees and non-panel managers may not; only HR makes it final
    const blind = W.mods.cycles.cycleDetail(c("hana"), cy.id, NOW).nominations as any[];
    const idOf = (nominationId: string) => nominationId;
    expect(fails(() => W.mods.cycles.shortlist(c("ella"), cy.id, { nominationIds: [] }, NOW))).toMatchObject({ status: 403 });
    expect(fails(() => W.mods.cycles.shortlist(c("mike"), cy.id, { nominationIds: [] }, NOW))).toMatchObject({ status: 403 });
    expect(fails(() => W.mods.cycles.shortlist(c("mona"), cy.id, { nominationIds: ["nope"] }, NOW))).toMatchObject({ status: 404 });
    expect(fails(() => W.mods.cycles.shortlist(c("hana"), cy.id, { nominationIds: [], finalize: true }, NOW))).toMatchObject({ status: 400, code: "empty_shortlist" });
    const picks = [idOf(nEllaByMike.id), idOf(nMikeByMona.id)];
    expect(blind.map((b) => b.id).sort()).toEqual([nEllaByMike.id, nPeteByMike.id, nMikeByMona.id].sort());
    W.mods.cycles.shortlist(c("mona"), cy.id, { nominationIds: picks }, NOW); // a panel member picks, still blind
    expect(W.mods.cycles.cycleDetail(c("hana"), cy.id, NOW).nominations.every((n) => n.blind)).toBe(true);
    expect(fails(() => W.mods.cycles.shortlist(c("mona"), cy.id, { nominationIds: picks, finalize: true }, NOW))).toMatchObject({ status: 403 });
    const revealed = W.mods.cycles.shortlist(c("hana"), cy.id, { nominationIds: picks, finalize: true }, NOW);
    expect(revealed.cycle.status).toBe("shortlisted");
    expect(revealed.nominations.every((n) => !n.blind)).toBe(true);
    const names = (revealed.nominations as any[]).map((n) => `${n.nomineeName} <- ${n.nominatedByName} (${n.shortlisted})`);
    expect(names).toEqual(["Ella Self <- Mike Direct (true)", "Mike Direct <- Mona Skip (true)", "Pete Peer <- Mike Direct (false)"]); // A to Z by nominee
    expect(fails(() => W.mods.cycles.shortlist(c("hana"), cy.id, { nominationIds: picks }, NOW))).toMatchObject({ status: 409, code: "shortlist_final" });

    // before the outcome is announced a nominee, their chain and the nominator see nothing about it, except HR and the nominator themselves
    expect(W.mods.cycles.nominatedBy(c("ella"), W.P.ella)).toEqual([]);
    expect(W.mods.cycles.nominatedBy(c("mike"), W.P.ella).map((e) => e.nominatedByName)).toEqual(["Mike Direct"]); // his own nomination
    expect(W.mods.cycles.nominatedBy(c("mona"), W.P.ella)).toEqual([]);
    expect(W.mods.cycles.nominatedBy(c("hana"), W.P.ella)).toHaveLength(1);

    // deciding
    expect(fails(() => W.mods.cycles.decide(c("mona"), cy.id, [], NOW))).toMatchObject({ status: 403 });
    expect(fails(() => W.mods.cycles.decide(c("hana"), cy.id, [{ nominationId: nEllaByMike.id, outcome: "selected" }], NOW))).toMatchObject({ status: 400, code: "outcomes_missing" });
    expect(fails(() => W.mods.cycles.decide(c("hana"), cy.id, [{ nominationId: nPeteByMike.id, outcome: "selected" }], NOW))).toMatchObject({ status: 400, code: "not_shortlisted_nomination" });
    expect(fails(() => W.mods.cycles.decide(c("hana"), cy.id, [{ nominationId: nEllaByMike.id, outcome: "winner" }, { nominationId: nMikeByMona.id, outcome: "not_selected" }], NOW))).toMatchObject({ status: 400 });
    const decided = W.mods.cycles.decide(c("hana"), cy.id, [{ nominationId: nEllaByMike.id, outcome: "selected", note: "Clear, sustained impact on the team" }, { nominationId: nMikeByMona.id, outcome: "not_selected", note: "Strong, and the panel could only pick one this month" }], NOW + 1000);
    expect(decided.cycle).toMatchObject({ status: "decided", decidedAt: NOW + 1000 });
    expect(fails(() => W.mods.cycles.decide(c("hana"), cy.id, [], NOW))).toMatchObject({ status: 409, code: "already_decided" });

    // EVERY nominee has a "Nominated by" entry, whatever the outcome (selected, not selected, and not even shortlisted)
    const entry = (viewer: Who, nominee: Who) => W.mods.cycles.nominatedBy(c(viewer), W.P[nominee]);
    expect(entry("ella", "ella")).toMatchObject([{ nominatedByName: "Mike Direct", outcome: "selected", cycleTitle: "November Spotlight" }]);
    expect(entry("mike", "mike")).toMatchObject([{ nominatedByName: "Mona Skip", outcome: "not_selected" }]);
    expect(entry("pete", "pete")).toMatchObject([{ nominatedByName: "Mike Direct", outcome: "not_selected" }]);
    expect(entry("hana", "pete")).toHaveLength(1);
    expect(entry("mike", "ella")).toHaveLength(1); // the chain
    // the same visibility as the person page: peers and other orgs get a refusal
    expect(fails(() => entry("dan", "pete"))).toMatchObject({ status: 403 });
    expect(fails(() => entry("bob", "pete"))).toMatchObject({ status: 403 });

    // audited
    const actions = W.mods.audit.listAudit(W.ws).map((a) => a.action);
    for (const a of ["cycle.open", "cycle.panel", "cycle.close", "cycle.shortlist", "cycle.shortlist_final", "cycle.decide", "nomination.create"]) expect(actions).toContain(a);
    expect(JSON.stringify(W.mods.audit.listAudit(W.ws))).not.toContain("Led the migration"); // citations are never copied into the audit log
  });

  it("HR runs a full cycle through the routes alone", async () => {
    const cycles = await W.route("kudos/cycles");
    const one = await W.route("kudos/cycles/[id]");
    const close = await W.route("kudos/cycles/[id]/close");
    const noms = await W.route("kudos/cycles/[id]/nominations");
    const panel = await W.route("kudos/cycles/[id]/panel");
    const shortlist = await W.route("kudos/cycles/[id]/shortlist");
    const decide = await W.route("kudos/cycles/[id]/decide");
    const nominated = await W.route("kudos/nominated/[personId]");

    expect((await W.call(cycles.POST, "ella", { method: "POST", body: { kind: "spotlight", title: "No" } })).status).toBe(403);
    const created = await W.call(cycles.POST, "hana", { method: "POST", body: { kind: "spotlight", title: "December Spotlight", periodLabel: "Dec 2026" } });
    expect(created.status).toBe(201);
    const id = created.json.cycle.id as string;
    const p = { id };
    expect((await W.call(panel.PUT, "hana", { method: "PUT", params: p, body: { personIds: [W.P.lea] } })).status).toBe(200);
    expect((await W.call(panel.PUT, "mike", { method: "PUT", params: p, body: { personIds: [W.P.lea] } })).status).toBe(403);

    const n1 = await W.call(noms.POST, "mike", { method: "POST", params: p, body: { nomineePersonId: W.P.ella, citation: "Great quarter" } });
    expect(n1.status).toBe(201);
    expect((await W.call(noms.POST, "mike", { method: "POST", params: p, body: { nomineePersonId: W.P.ella, citation: "Again" } })).status).toBe(409);
    expect((await W.call(noms.POST, "ella", { method: "POST", params: p, body: { nomineePersonId: W.P.pete, citation: "x" } })).status).toBe(403);
    expect((await W.call(close.POST, "mike", { method: "POST", params: p })).status).toBe(403);
    expect((await W.call(close.POST, "hana", { method: "POST", params: p })).status).toBe(200);
    expect((await W.call(noms.POST, "mike", { method: "POST", params: p, body: { nomineePersonId: W.P.pete, citation: "Late" } })).status).toBe(409);

    const blind = await W.call(one.GET, "lea", { params: p });
    expect(blind.json.nominations).toHaveLength(1);
    expect(blind.json.nominations[0].blind).toBe(true);
    const nid = blind.json.nominations[0].id as string;
    expect((await W.call(shortlist.POST, "lea", { method: "POST", params: p, body: { nominationIds: [nid] } })).status).toBe(200);
    expect((await W.call(shortlist.POST, "hana", { method: "POST", params: p, body: { nominationIds: [nid], finalize: true } })).status).toBe(200);
    expect((await W.call(decide.POST, "hana", { method: "POST", params: p, body: { outcomes: [{ nominationId: nid, outcome: "special_mention", note: "Well deserved" }] } })).json.cycle.status).toBe("decided");

    const seen = await W.call(nominated.GET, "ella", { params: { personId: W.P.ella } });
    expect(seen.json.entries).toMatchObject([{ nominatedByName: "Mike Direct", outcome: "special_mention", outcomeNote: "Well deserved" }]);
    expect((await W.call(nominated.GET, "dan", { params: { personId: W.P.ella } })).status).toBe(403);
    expect((await W.call(cycles.GET, "bob")).json.cycles).toEqual([]); // another org has its own cycles
    expect((await W.call(one.GET, "bob", { params: p })).status).toBe(404);
  });
});
