import { z } from "zod";

// Request bodies shared by the calendar routes (a route file may only export handlers).
export const ClientBody = z.object({ name: z.string().min(1).max(80), domains: z.array(z.string().max(120)).max(20).optional(), projectId: z.string().max(80).nullish() });
