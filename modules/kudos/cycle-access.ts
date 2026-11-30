import { seesEveryone, type AccessCtx } from "@/modules/identity/access";

// HR, leadership and admins run nomination cycles (open, close, shortlist, decide) without developer help.
export const canManageCycles = (ctx: Pick<AccessCtx, "access">) => seesEveryone(ctx);
