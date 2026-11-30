import type { CalendarSink } from "./types";

// The calendar module registers its sink here at startup (setCalendarSink). With no sink, synced events are counted and
// reported but not stored, and health says so. Kept on globalThis so dev hot reloads keep one registry.
export type PurgeHook = (a: { workspaceId: string; accountId: string; personId: string | null; connector: string }) => void;
const g = globalThis as unknown as { __calendarSink?: CalendarSink | null; __purgeHooks?: Map<string, PurgeHook> };

export const setCalendarSink = (s: CalendarSink | null) => void (g.__calendarSink = s);
export const calendarSink = (): CalendarSink | null => g.__calendarSink ?? null;

// Any other module that caches a connector's data can register a purge hook; it runs when an account is unlinked.
const hooks = (g.__purgeHooks ??= new Map<string, PurgeHook>());
export const registerPurgeHook = (name: string, fn: PurgeHook) => void hooks.set(name, fn);
export const purgeHooks = () => [...hooks.values()];
