import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

// Encrypts ClickUp tokens before they are stored (AES-256-GCM). The key is derived from AUTH_SECRET, so a copy of the
// database alone is useless without it. GCM also detects tampering: a modified value fails to decrypt.
function key(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 16) throw new Error("AUTH_SECRET is missing or too short (use at least 32 random characters).");
  return Buffer.from(hkdfSync("sha256", secret, "clickup-assistant", "token-encryption-v1", 32));
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function decrypt(blob: string): string {
  const [v, iv, tag, data] = blob.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("Unsupported encrypted value");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

// ---- Dedicated data key (DATA_KEY) ----------------------------------------------------------------------------------
// Stored tool tokens are sealed with DATA_KEY, a random 32-byte key kept apart from AUTH_SECRET, so rotating the sign-in
// secret never makes saved tokens unreadable. Format: enc2:<keyVersion>:<iv>.<tag>.<data> (base64url, AES-256-GCM, the
// "enc2:<keyVersion>" prefix is bound in as associated data). DATA_KEY_VERSION (default 1) names the current key;
// DATA_KEY_PREVIOUS ("<version>:<key>,...") keeps older keys readable while their values are re-sealed.
export const DATA_KEY_HELP = "DATA_KEY must be 32 random bytes written as 64 hex characters or base64 (make one with: openssl rand -base64 32).";

export function parseDataKey(raw: string): Buffer {
  const s = raw.trim();
  const buf = /^[0-9a-f]{64}$/i.test(s) ? Buffer.from(s, "hex") : Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (buf.length !== 32) throw new Error(DATA_KEY_HELP);
  return buf;
}

export const hasDataKey = () => !!process.env.DATA_KEY?.trim();

export function dataKeyVersion(): number {
  const v = Number(process.env.DATA_KEY_VERSION ?? 1);
  if (!Number.isInteger(v) || v < 1) throw new Error("DATA_KEY_VERSION must be a whole number of 1 or more.");
  return v;
}

function dataKeyFor(version: number): Buffer {
  if (hasDataKey() && version === dataKeyVersion()) return parseDataKey(process.env.DATA_KEY!);
  for (const part of (process.env.DATA_KEY_PREVIOUS ?? "").split(",")) {
    const i = part.indexOf(":");
    if (i > 0 && Number(part.slice(0, i).trim()) === version) return parseDataKey(part.slice(i + 1));
  }
  throw new Error(`No data key with version ${version} is configured (set DATA_KEY, or keep the old one in DATA_KEY_PREVIOUS).`);
}

export const isSealedWithDataKey = (v: string) => v.startsWith("enc2:");
export const sealedKeyVersion = (v: string): number | null => (isSealedWithDataKey(v) ? Number(v.split(":")[1]) : null);

export function sealWithDataKey(plain: string): string {
  const version = dataKeyVersion();
  const prefix = `enc2:${version}`;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", dataKeyFor(version), iv);
  c.setAAD(Buffer.from(prefix));
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `${prefix}:${[iv, c.getAuthTag(), data].map((b) => b.toString("base64url")).join(".")}`;
}

export function openWithDataKey(sealed: string): string {
  const [tag0, ver, payload] = [sealed.slice(0, 4), sealed.split(":")[1], sealed.split(":").slice(2).join(":")];
  const version = Number(ver);
  if (tag0 !== "enc2" || !Number.isInteger(version) || !payload) throw new Error("Unsupported encrypted value");
  const [iv, tag, data] = payload.split(".");
  if (!iv || !tag || !data) throw new Error("Unsupported encrypted value");
  const d = createDecipheriv("aes-256-gcm", dataKeyFor(version), Buffer.from(iv, "base64url"));
  d.setAAD(Buffer.from(`enc2:${version}`));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}
