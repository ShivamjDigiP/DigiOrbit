import type { ConnectorId } from "../types";
import { figmaAdapter } from "./figma";
import { googleCalendarAdapter } from "./google-calendar";
import { microsoftCalendarAdapter } from "./microsoft-calendar";
import { slackAdapter } from "./slack";
import type { Adapter } from "./types";

export const ADAPTERS: Record<ConnectorId, Adapter> = {
  google_calendar: googleCalendarAdapter,
  microsoft_calendar: microsoftCalendarAdapter,
  slack: slackAdapter,
  figma: figmaAdapter,
};
