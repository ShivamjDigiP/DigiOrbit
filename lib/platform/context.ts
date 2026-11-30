import { AsyncLocalStorage } from "node:async_hooks";

// Who is making the current platform request, set once at the edge of each /api/cxo route (see guard.ts).
import type { Access } from "@/modules/identity/access";

export type Role = "owner" | "cxo" | "manager" | "developer"; // legacy membership role; access levels decide permissions now
// personId: the person this login IS (null until linked). access: what they may see and do (see modules/identity/access.ts).
export type PlatformCtx = { userId: string; workspaceId: string; role: Role; name: string; email: string; personId: string | null; access: Access[] };

const g = globalThis as unknown as { __platformAls?: AsyncLocalStorage<PlatformCtx> };
const als = (g.__platformAls ??= new AsyncLocalStorage<PlatformCtx>());

export const runAsPlatform = <T,>(ctx: PlatformCtx, fn: () => T): T => als.run(ctx, fn);
export const currentPlatform = () => als.getStore();

export function requirePlatform(): PlatformCtx {
  const c = als.getStore();
  if (!c) throw new Error("Not signed in to the platform");
  return c;
}
