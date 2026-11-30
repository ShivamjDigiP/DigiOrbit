import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY, NOW, world, type World } from "./kudos-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

let W: World;
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  W = await world();
});
afterEach(() => vi.useRealTimers());

const send = (who: Parameters<World["ctx"]>[0], to: Parameters<World["ctx"]>[0], extra: Record<string, unknown> = {}, now = NOW) =>
  W.mods.kudos.sendKudos(W.ctx(who) as any, { toPersonId: W.P[to], message: "Thanks for the careful fix", ...extra }, { now });
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return { status: (e as any).status, code: (e as any).code, message: (e as Error).message };
  }
  return null;
};

describe("kudos limits are enforced on the server", () => {
  it("a message is required (and at most 280 characters)", () => {
    expect(code(() => W.mods.kudos.sendKudos(W.ctx("ella") as any, { toPersonId: W.P.pete, message: "   " }, { now: NOW }))).toMatchObject({ status: 400, code: "message_required" });
    expect(code(() => W.mods.kudos.sendKudos(W.ctx("ella") as any, { toPersonId: W.P.pete }, { now: NOW }))).toMatchObject({ status: 400, code: "message_required" });
    expect(code(() => send("ella", "pete", { message: "x".repeat(281) }))).toMatchObject({ status: 400, code: "message_too_long" });
    expect(code(() => send("ella", "pete", { message: "x".repeat(280) }))).toBeNull();
  });

  it("no self-kudos", () => {
    expect(code(() => send("ella", "ella"))).toMatchObject({ status: 400, code: "self_kudos" });
    expect(W.db().prepare("SELECT COUNT(*) AS n FROM kudos").get()).toEqual({ n: 0 });
  });

  it("at most 2 to the same person in a week; a third is refused with a code, other people are still fine", () => {
    send("ella", "pete", {}, NOW);
    send("ella", "pete", {}, NOW + 1000);
    expect(code(() => send("ella", "pete", {}, NOW + 2000))).toMatchObject({ status: 429, code: "per_person_limit" });
    expect(code(() => send("ella", "dan", {}, NOW + 2000))).toBeNull();
    // the allowance returns once the oldest of the two is more than 7 days old
    expect(code(() => send("ella", "pete", {}, NOW + 7 * DAY + 500))).toBeNull();
  });

  it("5 a week per sender: the sixth is refused, whoever it is for", () => {
    for (const to of ["pete", "dan", "zoe", "mike", "mona"] as const) send("ella", to, {}, NOW);
    const sixth = code(() => send("ella", "hana", {}, NOW + 5000));
    expect(sixth).toMatchObject({ status: 429, code: "weekly_limit" });
    expect(W.db().prepare("SELECT COUNT(*) AS n FROM kudos WHERE from_person_id = ?").get(W.P.ella)).toEqual({ n: 5 });
    // someone else is not affected by Ella's limit
    expect(code(() => send("pete", "hana", {}, NOW + 5000))).toBeNull();
    // 7 days later the allowance is back
    expect(code(() => send("ella", "hana", {}, NOW + 7 * DAY + 1))).toBeNull();
  });

  it("hiding a kudos does not give the sender their allowance back", () => {
    const ids: string[] = [];
    for (const to of ["pete", "dan", "zoe", "mike", "mona"] as const) ids.push(send("ella", to, {}, NOW).kudos.id);
    W.mods.kudos.hideKudos(W.ctx("hana") as any, ids[0], "Not appropriate", NOW + 10);
    expect(code(() => send("ella", "hana", {}, NOW + 20))).toMatchObject({ status: 429, code: "weekly_limit" });
  });

  it("the recipient must be an active person in the same org", () => {
    expect(code(() => send("ella", "ian"))).toMatchObject({ status: 404 });
    expect(code(() => send("ella", "bob"))).toMatchObject({ status: 404 });
    expect(code(() => W.mods.kudos.sendKudos(W.ctx("ella") as any, { toPersonId: "nobody", message: "hi" }, { now: NOW }))).toMatchObject({ status: 404 });
  });

  it("default visibility is org; team and private can be chosen; anything else is refused", () => {
    expect(send("ella", "pete").kudos.visibility).toBe("org");
    expect(send("ella", "dan", { visibility: "team" }).kudos.visibility).toBe("team");
    expect(send("ella", "zoe", { visibility: "private" }).kudos.visibility).toBe("private");
    expect(code(() => send("pete", "dan", { visibility: "everyone" }))).toMatchObject({ status: 400 });
  });

  it("links must be http(s); at most 5", () => {
    expect(code(() => send("ella", "pete", { evidenceUrls: ["javascript:alert(1)"] }))).toMatchObject({ status: 400 });
    expect(code(() => send("ella", "pete", { evidenceUrls: ["not a url"] }))).toMatchObject({ status: 400 });
    expect(code(() => send("ella", "pete", { evidenceUrls: Array.from({ length: 6 }, (_, i) => `https://a.com/${i}`) }))).toMatchObject({ status: 400 });
    expect(send("ella", "pete", { evidenceUrls: ["https://a.com/pr/1"] }).kudos.evidenceUrls).toEqual(["https://a.com/pr/1"]);
  });

  it("a login that is not linked to a person cannot send", () => {
    expect(code(() => W.mods.kudos.sendKudos({ ...(W.ctx("ella") as any), personId: null }, { toPersonId: W.P.pete, message: "hi" }, { now: NOW }))).toMatchObject({ status: 403 });
  });

  it("the sender is always the signed-in person, through the route as well, and limits answer 429 with a code", async () => {
    const r = await W.route("kudos");
    const post = (who: any, body: unknown) => W.call(r.POST, who, { method: "POST", body });
    const ok = await post("ella", { toPersonId: W.P.pete, message: "Great review", fromPersonId: W.P.mona });
    expect(ok.status).toBe(201);
    expect(ok.json.kudos.fromPersonId).toBe(W.P.ella);
    expect(ok.json.you).toMatchObject({ sentThisWeek: 1, remainingThisWeek: 4, weeklyLimit: 5, perPersonLimit: 2 });
    await post("ella", { toPersonId: W.P.pete, message: "Again" });
    const third = await post("ella", { toPersonId: W.P.pete, message: "A third" });
    expect(third.status).toBe(429);
    expect(third.json.code).toBe("per_person_limit");
    expect((await post("ella", { toPersonId: W.P.ella, message: "me" })).status).toBe(400);
    expect((await post("ella", { toPersonId: W.P.dan, message: "" })).status).toBe(400);
    for (const to of ["dan", "zoe", "mike"]) expect((await post("ella", { toPersonId: W.P[to as "dan"], message: "Nice" })).status).toBe(201);
    const sixth = await post("ella", { toPersonId: W.P.mona, message: "Nice" });
    expect(sixth.status).toBe(429);
    expect(sixth.json.code).toBe("weekly_limit");
  });

  it("two requests that arrive together cannot both pass the last slot", () => {
    for (const to of ["pete", "dan", "zoe", "mike"] as const) send("ella", to, {}, NOW);
    const results = [code(() => send("ella", "mona", {}, NOW)), code(() => send("ella", "hana", {}, NOW))];
    expect(results.filter((r) => r === null)).toHaveLength(1);
    expect(W.db().prepare("SELECT COUNT(*) AS n FROM kudos WHERE from_person_id = ?").get(W.P.ella)).toEqual({ n: 5 });
  });
});

describe("hiding a kudos", () => {
  it("needs a reason, is audited, and only HR, admins or the recipient's manager may do it", () => {
    const k = send("ella", "pete").kudos;
    expect(code(() => W.mods.kudos.hideKudos(W.ctx("dan") as any, k.id, "no", NOW))).toMatchObject({ status: 403 });
    expect(code(() => W.mods.kudos.hideKudos(W.ctx("ella") as any, k.id, "I regret it", NOW))).toMatchObject({ status: 403 });
    expect(code(() => W.mods.kudos.hideKudos(W.ctx("lea") as any, k.id, "leadership is not a moderator", NOW))).toMatchObject({ status: 403 });
    expect(code(() => W.mods.kudos.hideKudos(W.ctx("hana") as any, k.id, "", NOW))).toMatchObject({ status: 400, code: "reason_required" });
    const hidden = W.mods.kudos.hideKudos(W.ctx("hana") as any, k.id, "Not a work matter", NOW + 5);
    expect(hidden.hidden).toBe(true);
    expect(code(() => W.mods.kudos.hideKudos(W.ctx("hana") as any, k.id, "again", NOW))).toMatchObject({ status: 409 });
    const entry = W.mods.audit.listAudit(W.ws).find((a) => a.action === "kudos.hide")!;
    expect(entry).toMatchObject({ actorUserId: "u_hana", subjectKind: "kudos", subjectId: k.id });
    expect(JSON.stringify(entry.detail)).toContain("Not a work matter");
    expect(JSON.stringify(entry.detail)).not.toContain("careful fix"); // the message text is never audited
  });

  it("the recipient's manager can hide, through the route", async () => {
    const k = send("ella", "pete").kudos;
    const r = await W.route("kudos/[id]/hide");
    expect((await W.call(r.POST, "dan", { method: "POST", body: { reason: "nope" }, params: { id: k.id } })).status).toBe(403);
    expect((await W.call(r.POST, "bob", { method: "POST", body: { reason: "other org" }, params: { id: k.id } })).status).toBe(404);
    expect((await W.call(r.POST, "mike", { method: "POST", body: { reason: "Please keep it professional" }, params: { id: k.id } })).status).toBe(200);
  });
});
