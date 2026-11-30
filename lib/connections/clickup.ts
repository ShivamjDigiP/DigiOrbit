import { clickup } from "../clickup/client";
import { currentAuth } from "../auth/context";
import { secretInfo } from "./secrets";
import { result, withTimeout } from "./types";

const action = { type: "token", endpoint: "/api/connections/clickup", label: "Save token", placeholder: "Paste your ClickUp personal API token", helpUrl: "https://app.clickup.com/settings/apps", helpLabel: "Get a token" } as const;

export async function checkClickUp() {
  const saved = await secretInfo("clickup");
  const disconnect = saved && !saved.unreadable ? "/api/connections/clickup" : undefined;
  if (!currentAuth()?.token && !process.env.CLICKUP_API_TOKEN) {
    return result("clickup", "ClickUp API", saved?.unreadable ? "down" : "off", saved?.unreadable ? "The saved token cannot be read any more (AUTH_SECRET changed). Paste it again." : "Not connected. Paste your personal ClickUp API token to see your own tasks here.", { action });
  }
  try {
    const [{ user }, { teams }] = await withTimeout(Promise.all([clickup<{ user: any }>("/user"), clickup<{ teams: any[] }>("/team")]), 8000, "ClickUp");
    const n = teams.length;
    return result("clickup", "ClickUp API", "ok", `Connected as ${user.username}. ${n} workspace${n === 1 ? "" : "s"} reachable.`, { action, disconnect });
  } catch (e) {
    const msg = (e as Error).message;
    return result("clickup", "ClickUp API", "down", /not set|no token|not connected/i.test(msg) ? msg : `Cannot reach ClickUp: ${msg}`, { action, disconnect });
  }
}
