import type { Migration } from "@/lib/db/migrations";

// Database migrations owned by the identity module. Reserved ids: 200-299. Append-only: never edit one that has shipped.
export const IDENTITY_MIGRATIONS: Migration[] = [];
