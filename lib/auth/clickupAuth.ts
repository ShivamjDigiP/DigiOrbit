// Checking a personal ClickUp API token when someone connects their ClickUp (Configs). ClickUp is no longer a way to
// sign in: everyone signs in with their DigiOrbit account (lib/platform/auth.ts) and connects ClickUp afterwards.
const API = "https://api.clickup.com/api/v2";

export type ClickUpUser = { id: string; username: string; email: string };

// Returns the person behind a token, or null when ClickUp rejects it. Network problems throw.
export async function fetchUser(token: string): Promise<ClickUpUser | null> {
  const res = await fetch(`${API}/user`, { headers: { Authorization: token }, cache: "no-store" });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error(`ClickUp answered ${res.status}`);
  const { user } = (await res.json()) as { user?: { id: number | string; username?: string; email?: string } };
  if (!user?.id) return null;
  return { id: String(user.id), username: String(user.username ?? "ClickUp user"), email: String(user.email ?? "") };
}
