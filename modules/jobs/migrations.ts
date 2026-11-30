import type { Migration } from "@/lib/db/migrations";

// Database migrations owned by the jobs module. Reserved ids: 400-499. Append-only: never edit one that has shipped.
export const JOBS_MIGRATIONS: Migration[] = [];
