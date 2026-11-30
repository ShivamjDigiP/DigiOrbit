import type { AccountRow, Deps } from "../accounts";
import type { ConnectorDef } from "../registry";
import type { TokenResponse } from "../oauth";
import type { CalendarEventMeta, DataCheckResult } from "../types";

export type AdapterDeps = Required<Pick<Deps, "now">> & { fetch: typeof fetch; env: NodeJS.ProcessEnv };

// What an adapter learns about the account when a person finishes connecting it.
export type Identified = { externalId: string; externalDomain: string | null; label?: string | null; settings?: Record<string, unknown> };

export type SyncInput = {
  account: AccountRow;
  def: ConnectorDef;
  token: string;
  deps: AdapterDeps;
  /** the org's own e-mail domains plus the account's domain (calendars: decides "internal") */
  internalDomains: string[];
};

export type SyncOutput = {
  cursor: Record<string, unknown> | null;
  counts: Record<string, number>;
  notes: string[];
  partial?: boolean;
  events?: CalendarEventMeta[];
  removedIds?: string[];
};

export interface Adapter {
  /** reads who the account is from the token response; throws ConnectorError when it must be refused (wrong Workspace domain) */
  identify(tr: TokenResponse, ctx: { deps: AdapterDeps; orgDomains: string[]; personId: string | null }): Promise<Identified>;
  /** collect since the cursor. Throws ConnectorError({reconnect:true}) when the token no longer works. */
  sync(i: SyncInput): Promise<SyncOutput>;
  /** the Data check: recount by a second route and compare (calendar: against the stored events) */
  dataCheck?(i: SyncInput, out: SyncOutput): Promise<DataCheckResult>;
}
