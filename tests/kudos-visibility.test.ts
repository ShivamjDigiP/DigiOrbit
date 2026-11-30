import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, world, type Who, type World } from "./kudos-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

// Kudos by Ella (team Mike) to Pete (team Mike):  org / team / private versions, and one from Dan (another team) to Zoe.
let W: World;
let ids: Record<string, string>;
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  W = await world();
  // seeded directly: three kudos from one sender to one person would pass the per-person limit of the sending path
  let n = 0;
  const s = (from: Who, to: Who, visibility: string, at: number) => {
    const id = `k${++n}`;
    W.db().prepare("INSERT INTO kudos (id, workspace_id, from_person_id, to_person_id, message, visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, W.ws, W.P[from], W.P[to], `${visibility} from ${from} to ${to}`, visibility, at);
    return id;
  };
  ids = {
    org: s("ella", "pete", "org", NOW - 5000),
    team: s("ella", "pete", "team", NOW - 4000),
    priv: s("ella", "pete", "private", NOW - 3000),
    danOrg: s("dan", "zoe", "org", NOW - 2000),
    danTeam: s("dan", "zoe", "team", NOW - 1000),
    danPriv: s("dan", "zoe", "private", NOW - 500),
  };
});
afterEach(() => vi.useRealTimers());

const seen = (who: Who, opts: Record<string, unknown> = {}) => new Set(W.mods.kudos.listFeed(W.ctx(who) as any, opts as any).items.map((i) => i.id));
const names = (set: Set<string>) => Object.entries(ids).filter(([, id]) => set.has(id)).map(([k]) => k).sort();

describe("kudos visibility", () => {
  it("each viewer sees exactly the kudos they are meant to", () => {
    expect(names(seen("ella"))).toEqual(["danOrg", "org", "priv", "team"]); // her own three plus the org-wide one
    expect(names(seen("pete"))).toEqual(["danOrg", "org", "priv", "team"]); // the recipient of her three
    expect(names(seen("mike"))).toEqual(["danOrg", "danTeam", "org", "priv", "team"]); // the recipient's manager sees private; Dan is on his manager's team
    expect(names(seen("dan"))).toEqual(["danOrg", "danPriv", "danTeam", "org"]); // his own; Ella's team and private ones are not his
    expect(names(seen("zoe"))).toEqual(["danOrg", "danPriv", "danTeam", "org"]); // the recipient of Dan's
    expect(names(seen("mona"))).toEqual(["danOrg", "danTeam", "org"]); // Dan's team includes his manager; she manages neither recipient
  });

  it("private kudos never reach anyone else, HR and leadership included; team kudos stay with the sender's team", () => {
    for (const who of ["hana", "lea", "ada"] as Who[]) expect(names(seen(who))).toEqual(["danOrg", "org"]);
    expect(seen("dan").has(ids.team)).toBe(false);
    expect(seen("mike").has(ids.team)).toBe(true);
    expect(seen("hana").has(ids.priv)).toBe(false);
    expect(seen("mona").has(ids.priv)).toBe(false);
  });

  it("another org sees nothing", () => {
    expect(W.mods.kudos.listFeed(W.ctx("bob") as any).items).toEqual([]);
  });

  it("the team scope narrows the feed to kudos involving the viewer's team", () => {
    expect(names(seen("mike", { scope: "team" }))).toEqual(["danOrg", "danTeam", "org", "priv", "team"]);
    expect(names(seen("dan", { scope: "team" }))).toEqual(["danOrg", "danPriv", "danTeam"]);
    expect(names(seen("ella", { scope: "sent" }))).toEqual(["org", "priv", "team"]);
    expect(names(seen("pete", { scope: "received" }))).toEqual(["org", "priv", "team"]);
  });

  it("a hidden kudos disappears for everyone but the sender (flagged) and HR's hidden list", () => {
    W.mods.kudos.hideKudos(W.ctx("hana") as any, ids.org, "Not a work matter", NOW);
    for (const who of ["pete", "dan", "mike", "hana", "lea"] as Who[]) expect(seen(who).has(ids.org)).toBe(false);
    const mine = W.mods.kudos.listFeed(W.ctx("ella") as any).items.find((i) => i.id === ids.org)!;
    expect(mine).toMatchObject({ hidden: true, hiddenReason: null }); // the sender is not told the reason text here
    const list = W.mods.kudos.listFeed(W.ctx("hana") as any, { scope: "hidden" });
    expect(list.items.map((i) => i.id)).toEqual([ids.org]);
    expect(list.items[0].hiddenReason).toBe("Not a work matter");
    expect(() => W.mods.kudos.listFeed(W.ctx("ella") as any, { scope: "hidden" })).toThrow(/Only HR/);
    expect(() => W.mods.kudos.listFeed(W.ctx("lea") as any, { scope: "hidden" })).toThrow(/Only HR/);
    expect(W.mods.kudos.kudosReceived(W.ctx("pete") as any, W.P.pete, 0, NOW + 1).map((k) => k.id)).not.toContain(ids.org);
  });

  it("only the viewer's own allowance and received count come back, never anyone else's", async () => {
    const f = W.mods.kudos.listFeed(W.ctx("pete") as any);
    expect(f.you).toMatchObject({ received: 3, sentThisWeek: 0, remainingThisWeek: 5 });
    const r = await W.route("kudos/feed");
    const res = await W.call(r.GET, "mike", { query: "scope=team&limit=2" });
    expect(res.status).toBe(200);
    expect(res.json.items).toHaveLength(2);
    expect(res.json.nextBefore).not.toBeNull();
    const next = await W.call(r.GET, "mike", { query: `scope=team&limit=2&before=${res.json.nextBefore}` });
    expect(next.json.items.map((i: any) => i.id).every((id: string) => !res.json.items.some((x: any) => x.id === id))).toBe(true);
    expect((await W.call(r.GET, "ella", { query: "scope=hidden" })).status).toBe(403);
  });

  it("a person's received kudos in the appraisal follow the same visibility: HR does not see private ones", () => {
    const hrView = W.mods.kudos.kudosReceived(W.ctx("hana") as any, W.P.pete, 0, NOW + 1).map((k) => k.id);
    expect(hrView).toEqual([ids.org]);
    const managerView = W.mods.kudos.kudosReceived(W.ctx("mike") as any, W.P.pete, 0, NOW + 1).map((k) => k.id).sort();
    expect(managerView).toEqual([ids.org, ids.team, ids.priv].sort());
    const self = W.mods.kudos.kudosReceived(W.ctx("pete") as any, W.P.pete, 0, NOW + 1).map((k) => k.id).sort();
    expect(self).toEqual([ids.org, ids.team, ids.priv].sort());
  });
});
