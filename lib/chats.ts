import { authKey } from "./auth/context";
import { tx } from "./db";
import { storeDb, storeReady } from "../modules/store/db";
import { capChats, deleteChatRow, getChatRow, listChatRows, putChatRow } from "../modules/store/chats";

// Chat sessions, one row each in the store_chats table (modules/store), kept per signed-in person (see authKey()).
const ID = /^[A-Za-z0-9-]{8,64}$/; // only ever accept simple ids
const MAX_SESSIONS = 100;

export type ChatSession = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  bubbles: any[]; // what the UI shows
  history: unknown[]; // what the model sees (Gemini-format messages)
  outcomes: Record<string, unknown>; // approve/reject results per proposal id
};
export type ChatMeta = Pick<ChatSession, "id" | "title" | "createdAt" | "updatedAt"> & { messages: number };

export const validId = (id: unknown): id is string => typeof id === "string" && ID.test(id);

export async function getChat(id: string): Promise<ChatSession | null> {
  if (!validId(id)) return null;
  try {
    await storeReady();
    return getChatRow(storeDb(), authKey(), id);
  } catch {
    return null;
  }
}

// Newest first.
async function all(): Promise<ChatSession[]> {
  try {
    await storeReady();
    return listChatRows(storeDb(), authKey());
  } catch {
    return [];
  }
}

export async function listChats(): Promise<ChatMeta[]> {
  return (await all()).map((s) => ({
    id: s.id,
    title: s.title,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    messages: s.bubbles.length,
  }));
}

const titleOf = (bubbles: any[]) => {
  const first = bubbles.find((b) => b.role === "user")?.text ?? "New chat";
  const t = String(first).replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
};

export async function saveChat(input: Pick<ChatSession, "id" | "bubbles" | "history" | "outcomes">): Promise<ChatMeta> {
  if (!validId(input.id)) throw new Error("Invalid chat id");
  const prev = await getChat(input.id);
  const now = new Date().toISOString();
  const session: ChatSession = {
    id: input.id,
    title: prev?.title ?? titleOf(input.bubbles),
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
    bubbles: input.bubbles.map((b) => ({ ...b, fresh: undefined })), // `fresh` is a one-time animation flag
    history: input.history,
    outcomes: input.outcomes ?? {},
  };
  await storeReady();
  const d = storeDb();
  const user = authKey();
  tx(() => {
    putChatRow(d, user, JSON.parse(JSON.stringify(session))); // drops undefined fields, as the JSON store did
    capChats(d, user, MAX_SESSIONS); // keep storage bounded: drop the oldest sessions beyond the cap
  }, d);
  return { id: session.id, title: session.title, createdAt: session.createdAt, updatedAt: now, messages: session.bubbles.length };
}

export async function deleteChat(id: string) {
  if (!validId(id)) return;
  await storeReady();
  deleteChatRow(storeDb(), authKey(), id);
}

const snip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

// Short digest of recent *other* conversations, so a new chat knows what you worked on lately.
export async function recentDigest(excludeId?: string, count = 3): Promise<string> {
  const recent = (await all()).filter((s) => s.id !== excludeId && s.bubbles.length > 0).slice(0, count);
  return recent
    .map((s) => {
      const lastUser = [...s.bubbles].reverse().find((b) => b.role === "user")?.text ?? "";
      const lastAnswer = [...s.bubbles].reverse().find((b) => b.role === "assistant" && !String(b.text).startsWith("Error:"))?.text ?? "";
      return `- ${s.updatedAt.slice(0, 10)} "${snip(s.title, 60)}". Last question: "${snip(String(lastUser), 120)}". Last answer: "${snip(String(lastAnswer).replace(/\s+/g, " "), 220)}"`;
    })
    .join("\n");
}
