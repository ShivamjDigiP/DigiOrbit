import { validateGemini, validateGroq, type KeyCheck } from "./ai";
import { githubLogin } from "./github";
import { fetchUser } from "../auth/clickupAuth";

// Everything whose secret can be connected from the Connections page: the name is both the storage key and the URL segment.
export const SECRET_PROVIDERS: Record<string, (secret: string) => Promise<KeyCheck>> = {
  github: async (token) => {
    const who = await githubLogin(token);
    return who.ok ? { ok: true } : who;
  },
  clickup: async (token) => {
    try {
      return (await fetchUser(token)) ? { ok: true } : { ok: false, error: "ClickUp rejected this token. Copy it again from ClickUp > Settings > Apps." };
    } catch (e) {
      return { ok: false, error: `Cannot reach ClickUp: ${(e as Error).message}` };
    }
  },
  gemini: validateGemini,
  groq: validateGroq,
};
