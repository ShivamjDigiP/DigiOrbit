// Each metric has one colour on every page. A colour names the metric; it never says good or bad.
// Amber and coral are never value colours: amber is for attention pills, coral for system errors.
export type MetricKey =
  | "tasksFinished"
  | "onTime"
  | "openNow"
  | "assigned"
  | "commits"
  | "prsMerged"
  | "prsOpen"
  | "reviews"
  | "projects"
  | "repos"
  | "people"
  | "integrations"
  | "other";

export const METRIC_COLOR: Record<MetricKey, string> = {
  tasksFinished: "var(--teal)",
  onTime: "var(--accent)",
  openNow: "var(--sky)",
  assigned: "var(--sky)",
  commits: "var(--accent)",
  prsMerged: "var(--teal)",
  prsOpen: "var(--sky)",
  reviews: "var(--pink)",
  projects: "var(--text)",
  repos: "var(--text)",
  people: "var(--text)",
  integrations: "var(--text)",
  other: "var(--slate)",
};

export const metricColor = (m: MetricKey) => METRIC_COLOR[m];

// Categorical series colours for splits inside one project or one person (frontend / backend …)
export const VIZ = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "var(--viz-4)", "var(--viz-5)", "var(--viz-6)"] as const;
export const LAYER_COLOR: Record<string, string> = { frontend: "var(--viz-1)", backend: "var(--viz-2)", mobile: "var(--viz-3)", infra: "var(--viz-5)", other: "var(--viz-6)" };
export const colorForKey = (key: string, i = 0) => LAYER_COLOR[key] ?? VIZ[i % VIZ.length];
