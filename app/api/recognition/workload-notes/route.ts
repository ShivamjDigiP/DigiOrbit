import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { workloadNotesFor } from "@/modules/recognition/run";
import type { WorkloadNotesResponse } from "@/modules/recognition/types";

// Private workload notes (a repeated off-hours pattern) for the signed-in manager's direct reports. Never shown to anyone else.
export const GET = withPlatform(
  async () => {
    await connection();
    const body: WorkloadNotesResponse = { notes: workloadNotesFor(currentCtx()) };
    return Response.json(body);
  },
  { team: true },
);
