import { authKey } from "./auth/context";
import { storeDb, storeReady } from "../modules/store/db";
import { addAudit, capAudit, listAuditRows } from "../modules/store/audit";
import { tx } from "./db";

// The audit log, kept separately for each signed-in person (see authKey()).
// It lives in the store_action_audit table (modules/store).
export type AuditEntry = {
  at: string;
  event: "proposed" | "approved" | "rejected" | "executed" | "failed" | "blocked" | "expired";
  tool: string;
  summary: string;
  detail?: string;
};

export async function audit(entry: Omit<AuditEntry, "at">) {
  try {
    await storeReady();
    const d = storeDb();
    const user = authKey();
    tx(() => {
      addAudit(d, user, { at: new Date().toISOString(), ...entry });
      capAudit(d, user);
    }, d);
  } catch (e) {
    // A failed log write must never block or fail the action itself
    console.error("[audit] could not write:", (e as Error).message);
  }
}

export const readAudit = async (limit = 50): Promise<AuditEntry[]> => {
  try {
    await storeReady();
    return listAuditRows(storeDb(), authKey(), limit) as AuditEntry[];
  } catch {
    return [];
  }
};
