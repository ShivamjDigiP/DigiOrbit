// Client-side checks for the "log a win" form. The server checks the same rules again (modules/recognition/wins.ts);
// this only gives the answer next to the field before anything is sent.

export const WIN_CATEGORY_OPTIONS = [
  { value: "delivery", label: "Delivery" },
  { value: "quality", label: "Quality" },
  { value: "collaboration", label: "Collaboration" },
  { value: "learning", label: "Learning" },
  { value: "client", label: "Client" },
  { value: "leadership", label: "Leadership" },
  { value: "other", label: "Other" },
] as const;

export type WinForm = { title: string; description: string; occurredOn: string; category: string; links: string; feedOptIn: boolean };
export type WinErrors = Partial<Record<"title" | "occurredOn" | "links" | "description", string>>;

export const emptyWinForm = (today: string): WinForm => ({ title: "", description: "", occurredOn: today, category: "delivery", links: "", feedOptIn: false });

export const splitLinks = (raw: string) => [...new Set(raw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean))];

export function validateWin(f: WinForm, today: string): WinErrors {
  const e: WinErrors = {};
  const title = f.title.replace(/\s+/g, " ").trim();
  if (title.length < 3 || title.length > 140) e.title = "Give the win a short title (3 to 140 characters).";
  if (f.description.trim().length > 2000) e.description = "The description is too long (at most 2000 characters).";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.occurredOn)) e.occurredOn = "Say when it happened.";
  else if (f.occurredOn > today) e.occurredOn = "A win cannot be dated in the future.";
  const links = splitLinks(f.links);
  if (!links.length) e.links = "Add evidence: a link to the work, such as a pull request, a task or a document.";
  else if (links.length > 10) e.links = "Add at most 10 links.";
  else {
    const bad = links.find((l) => !/^https:\/\/[^\s/]+\.[^\s]+$/i.test(l));
    if (bad) e.links = `"${bad.slice(0, 50)}" is not a web link. It must start with https://.`;
  }
  return e;
}

export const winBody = (f: WinForm) => ({
  title: f.title.replace(/\s+/g, " ").trim(),
  description: f.description.trim() || undefined,
  occurredOn: f.occurredOn,
  category: f.category,
  evidenceUrls: splitLinks(f.links),
  feedOptIn: f.feedOptIn,
});

export const WIN_STATUS_TEXT = { logged: "Waiting for your manager", acknowledged: "Acknowledged", question: "Your manager asked a question" } as const;
