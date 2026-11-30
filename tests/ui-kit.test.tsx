import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bannerStorageKey, bannerTone, type BannerItem } from "@/components/ui/Banner";
import { sparkPoints } from "@/components/ui/charts/Sparkline";
import { Delta } from "@/components/ui/Delta";
import { deltaText, fmt, rangeText, ago } from "@/components/ui/format";
import { Kpi, kpiValueText } from "@/components/ui/Kpi";
import { METRIC_COLOR } from "@/components/ui/metricColor";
import { bottomNavSplit, isActive, navItems } from "@/components/ui/nav";
import { parsePeriod, periodQuery, withPeriod } from "@/components/ui/period";
import { sortPeople } from "@/components/ui/people";
import { groupFacts } from "@/components/ui/PersonRow";
import { initialSort, sortableKeys, sortRows, Table, type Column } from "@/components/ui/Table";
import { pollJobs, readSyncAnswer, syncLabel, type JobStatus } from "@/components/ui/sync";
import { overviewNotes } from "@/components/cxo/OverviewScreen";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });

describe("neutral wording", () => {
  it("deltas are words only: no sign, arrow or colour", () => {
    expect(deltaText(214, 0, "tasks")).toBe("214 more tasks than the period before");
    expect(deltaText(3, 15, "tasks")).toBe("12 fewer tasks than the period before");
    expect(deltaText(5, 5, "tasks")).toBe("Same as the period before");
    const html = renderToStaticMarkup(<Delta now={1} before={9} unit="commits" />);
    expect(html).toContain("8 fewer commits");
    expect(html).not.toMatch(/[▲▼↑↓+]|teal|coral|green|red/);
  });

  it("formats counts, ranges and time ago", () => {
    expect(fmt(null)).toBe("–");
    expect(fmt(12_400)).toBe("12.4k");
    expect(rangeText(new Date(2026, 10, 3).getTime(), new Date(2026, 10, 27).getTime())).toMatch(/2026$/);
    const now = Date.UTC(2026, 10, 27, 12);
    expect(ago(now - 30_000, now)).toBe("just now");
    expect(ago(now - 12 * 60_000, now)).toBe("12 min ago");
    expect(ago(null, now)).toBe("never");
  });
});

describe("people lists are A to Z", () => {
  it("sortPeople ignores case and accents", () => {
    expect(sortPeople([{ name: "zoe" }, { name: "Asha" }, { name: "émile" }, { name: "Bob" }]).map((p) => p.name)).toEqual(["Asha", "Bob", "émile", "zoe"]);
  });

  it("groups 'Worth a look' facts into one row per person, A to Z", () => {
    const rows = groupFacts([
      { personId: "2", name: "Zed", text: "2 PRs open over 5 days" },
      { personId: "1", name: "Asha", text: "4 open tasks past due" },
      { personId: "2", name: "Zed", text: "1 open task past due" },
    ]);
    expect(rows.map((r) => r.name)).toEqual(["Asha", "Zed"]);
    expect(rows[1].facts).toHaveLength(2);
  });
});

type P = { id: string; name: string; done: number; role: string };
const cols: Column<P>[] = [
  { key: "name", header: "Name", mobile: "title", sortValue: (p) => p.name, cell: (p) => p.name },
  { key: "role", header: "Role", sortValue: (p) => p.role, cell: (p) => p.role },
  { key: "done", header: "Finished", numeric: true, sortValue: (p) => p.done, cell: (p) => p.done },
];
const people: P[] = [
  { id: "1", name: "Chen", done: 90, role: "Dev" },
  { id: "2", name: "asha", done: 3, role: "QA" },
  { id: "3", name: "Bea", done: 40, role: "Dev" },
];

describe("Table people rules", () => {
  it("numeric columns cannot be sorted when rows are people", () => {
    expect([...sortableKeys(cols, true)]).toEqual(["name", "role"]);
    expect([...sortableKeys(cols, false)]).toEqual(["name", "role", "done"]);
  });

  it("defaults to the name A to Z, and refuses another default for people", () => {
    expect(initialSort(cols, true)).toEqual({ key: "name", dir: "asc" });
    expect(() => initialSort(cols, true, { key: "done", dir: "desc" })).toThrow(/A to Z/);
    expect(sortRows(people, cols, initialSort(cols, true)).map((p) => p.name)).toEqual(["asha", "Bea", "Chen"]);
  });

  it("other tables may sort by numbers", () => {
    expect(sortRows(people, cols, { key: "done", dir: "desc" }).map((p) => p.done)).toEqual([90, 40, 3]);
  });

  it("renders people rows A to Z with no sort button on numeric headers", () => {
    const html = renderToStaticMarkup(<Table caption="People" columns={cols} rows={people} rowKey={(p) => p.id} rowsArePeople />);
    const order = ["asha", "Bea", "Chen"].map((n) => html.indexOf(`>${n}<`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toMatch(/<th[^>]*>Finished<\/th>/); // plain header, not a button
    expect(html).toContain('aria-sort="ascending"');
  });
});

describe("charts scale to their own values", () => {
  it("a sparkline uses its own min and max, so scale never compares two people", () => {
    const small = sparkPoints([1, 2, 3], 72, 32);
    const big = sparkPoints([100, 200, 300], 72, 32);
    expect(small).toEqual(big);
  });
  it("draws nothing for fewer than two points or all zeros", () => {
    expect(sparkPoints([5], 72, 32)).toBeNull();
    expect(sparkPoints([0, 0, 0], 72, 32)).toBeNull();
  });
});

describe("Kpi", () => {
  it("announces label, value and period, and uses the fixed metric colour", () => {
    const html = renderToStaticMarkup(<Kpi label="Tasks finished" metric="tasksFinished" value={1204} period="everything on record" />);
    expect(html).toContain('aria-label="Tasks finished: 1,204, everything on record"');
    expect(html).toContain("var(--teal)");
  });
  it("shows an en dash for a missing value", () => {
    expect(kpiValueText(null)).toBe("–");
    expect(kpiValueText(82, "percent")).toBe("82%");
  });
  it("never uses amber or coral as a value colour", () => {
    expect(Object.values(METRIC_COLOR).join(" ")).not.toMatch(/amber|coral/);
  });
});

describe("data notes banner", () => {
  const items: BannerItem[] = [
    { key: "a", tone: "info", text: "x" },
    { key: "b", tone: "attention", text: "y" },
  ];
  it("takes the most severe tone", () => {
    expect(bannerTone(items)).toBe("attention");
    expect(bannerTone([...items, { key: "c", tone: "critical", text: "z" }])).toBe("critical");
  });
  it("comes back when the notes change", () => {
    expect(bannerStorageKey("overview", items)).not.toBe(bannerStorageKey("overview", [...items, { key: "c", tone: "info", text: "" }]));
    expect(bannerStorageKey("overview", items)).toBe(bannerStorageKey("overview", [...items].reverse()));
  });
  it("overview joins failed syncs, bulk imports and unmatched accounts into one banner", () => {
    const { items: notes, action } = overviewNotes({
      integrations: [{ id: "g", provider: "github", label: "GitHub", status: "error", lastSyncAt: null, lastError: "bad token", partialNote: null }],
      quality: { importedTasks: 261, importDays: ["3 Nov"] },
      unlinked: [{ id: "u", externalId: "x", commits: 4, prs: 0 }],
    });
    expect(notes.map((n) => n.key)).toEqual(["fail:g", "import", "unmatched"]);
    expect(bannerTone(notes)).toBe("critical");
    expect(action?.href).toBe("/integrations");
  });
});

describe("period in the URL", () => {
  it("round-trips All, last 30 days and a custom range", () => {
    expect(periodQuery(null)).toBe("days=0");
    expect(parsePeriod(withPeriod("?x=1", { days: 30 }))).toEqual({ days: 30 });
    expect(parsePeriod(withPeriod("", { from: 10, to: 20 }))).toEqual({ from: 10, to: 20 });
    expect(withPeriod("?days=30&x=1", null)).toBe("?x=1");
    expect(parsePeriod("?days=12")).toBeNull();
  });
});

describe("rail", () => {
  it("plain employees see their own page, Recognition, Kudos and My work", () => {
    expect(navItems({ access: ["employee"], personId: "p1" }).map((i) => i.label)).toEqual(["My page", "Recognition", "Kudos", "Connections", "My work"]);
  });
  it("managers see team screens but not Admin", () => {
    const labels = navItems({ access: ["employee", "manager"], personId: "p1" }).map((i) => i.label);
    expect(labels).toContain("Overview");
    expect(labels).not.toContain("Admin");
  });
  it("HR shows only for HR, leadership and org admins", () => {
    const hr = (access: string[]) => navItems({ access: access as never, personId: "p1" }).some((i) => i.href === "/hr");
    expect(hr(["employee", "manager"])).toBe(false);
    expect(hr(["employee", "hr"])).toBe(true);
    expect(hr(["employee", "leadership"])).toBe(true);
    expect(hr(["employee", "org_admin"])).toBe(true);
  });
  it("org admins and leadership also see Admin", () => {
    expect(navItems({ access: ["employee", "org_admin"], personId: null }).map((i) => i.label)).toContain("Admin");
    expect(navItems({ access: ["employee", "leadership"], personId: null }).map((i) => i.label)).toContain("Admin");
  });
  it("marks the right item active and fits phones into four items plus More", () => {
    const items = navItems({ access: ["employee", "org_admin"], personId: null });
    expect(items.filter((i) => isActive(i, "/projects/abc")).map((i) => i.label)).toEqual(["Projects"]);
    expect(items.filter((i) => isActive(i, "/overview")).map((i) => i.label)).toEqual(["Overview"]);
    const { primary, more } = bottomNavSplit(items);
    expect(primary).toHaveLength(4);
    expect(more.map((i) => i.label)).toEqual(["Repositories", "Recognition", "Kudos", "Nominations", "HR", "Integrations", "Connections", "My work", "Admin"]);
  });
  it("every rail link and the org menu's links open a page that exists", () => {
    // every page route in app/, with (group) folders dropped and [param] folders matching any one segment
    const routes: RegExp[] = [];
    const walk = (dir: string, parts: string[]) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full, /^\(.*\)$/.test(name) ? parts : [...parts, /^\[.*\]$/.test(name) ? "[^/]+" : name]);
        else if (name === "page.tsx") routes.push(new RegExp(`^/${parts.join("/")}$`));
      }
    };
    walk(path.join(ROOT, "app"), []);
    const page = (href: string) => routes.some((r) => r.test(href.replace(/\/$/, "") || "/"));
    const hrefs = new Set<string>();
    for (const access of [["employee", "org_admin"], ["employee", "leadership"], ["employee", "manager"]] as const)
      for (const i of navItems({ access: [...access], personId: "p1" })) hrefs.add(i.href);
    for (const m of read("components/ui/AppHeader.tsx").matchAll(/href: "(\/[^"]*)"/g)) hrefs.add(m[1]);
    for (const h of hrefs) expect(page(h), h).toBe(true);
  });
  it("leadership without org_admin opens Admin on Roles", () => {
    expect(navItems({ access: ["employee", "leadership"], personId: null }).find((i) => i.label === "Admin")?.href).toBe("/admin/roles");
    expect(navItems({ access: ["employee", "org_admin"], personId: null }).find((i) => i.label === "Admin")?.href).toBe("/admin");
  });
});

describe("sync jobs", () => {
  it("reads the job answer and the older direct answers", () => {
    expect(readSyncAnswer({ jobs: [{ id: "j", integrationId: "i" }] })).toEqual({ jobs: [{ id: "j", integrationId: "i" }] });
    expect(readSyncAnswer({ results: [{ id: "i", ok: false, error: "x" }] })).toEqual({ outcomes: [{ integrationId: "i", ok: false, result: { id: "i", ok: false, error: "x" }, error: "x" }] });
    expect(readSyncAnswer({ ok: true, counts: { tasks: 3 } }, "i")).toMatchObject({ outcomes: [{ integrationId: "i", ok: true }] });
  });

  it("polls until every job is done or failed, reporting progress", async () => {
    const seq: Record<string, JobStatus["status"][]> = { a: ["queued", "running", "done"], b: ["running", "failed"] };
    const progress: number[] = [];
    const out = await pollJobs(
      [{ id: "a", integrationId: "ia" }, { id: "b", integrationId: "ib" }],
      async (id) => {
        const status = seq[id].shift()!;
        return { id, status, result: status === "done" ? { ok: true, counts: { commits: 2 } } : undefined, error: status === "failed" ? "bad token" : null };
      },
      { sleep: async () => {}, onProgress: (p) => progress.push(p.finished) },
    );
    expect(out.finished).toBe(2);
    expect(out.outcomes).toEqual([
      { integrationId: "ia", ok: true, result: { ok: true, counts: { commits: 2 } }, error: undefined },
      { integrationId: "ib", ok: false, error: "bad token" },
    ]);
    expect(progress).toEqual([0, 1, 2]);
  });

  it("stops on a missing job and on time out", async () => {
    const gone = await pollJobs([{ id: "x", integrationId: "i" }], async () => { throw Object.assign(new Error("Job not found"), { status: 404 }); }, { sleep: async () => {} });
    expect(gone.outcomes[0]).toMatchObject({ ok: false, error: "Job not found" });
    let t = 0;
    const slow = await pollJobs([{ id: "y", integrationId: "i" }], async (id) => ({ id, status: "running" }), { sleep: async (ms) => { t += ms; }, now: () => t, timeoutMs: 5000, intervalMs: 1000 });
    expect(slow.outcomes[0]).toMatchObject({ ok: false });
    expect(slow.outcomes[0].error).toMatch(/background/);
  });

  it("labels progress for several tools", () => {
    expect(syncLabel(false, null)).toBe("Sync now");
    expect(syncLabel(true, { total: 3, finished: 1, running: 1, outcomes: [] })).toBe("Syncing 2 of 3…");
  });
});

describe("design rules in source", () => {
  it("components/ui uses tokens, not hex colours", () => {
    const hits = files(path.join(ROOT, "components/ui")).filter((f) => /#[0-9a-fA-F]{3,8}\b/.test(readFileSync(f, "utf8").replace(/\/\/.*$/gm, "")));
    expect(hits.map((f) => path.relative(ROOT, f))).toEqual([]);
  });

  it("the project page has no share-of-commits line and no bars against the busiest person", () => {
    const src = read("components/cxo/ProjectDetailScreen.tsx");
    expect(src).not.toMatch(/% of commits|totalCommits|colMax|busiest|shareOfCommits/);
  });

  it("the restyled screens use no text glyphs, arrows or rainbow buttons", () => {
    for (const f of ["OverviewScreen", "ProjectsScreen", "ProjectDetailScreen", "ReposScreen", "IntegrationsScreen", "CxoShell"]) {
      const src = read(`components/cxo/${f}.tsx`);
      expect(src, f).not.toMatch(/[▲▼✓✗↗›✦⌘]|linear-gradient\(90deg|primaryStyle|bg-slate-900/);
    }
  });

  it("globals.css imports the tokens and no longer hard-codes the old navy", () => {
    const css = read("app/globals.css");
    expect(css).toContain('@import "./design-tokens.css";');
    expect(css).not.toContain("#060a18");
    expect(css.indexOf('@import "tailwindcss";')).toBeLessThan(css.indexOf('@import "./design-tokens.css";'));
  });
});
