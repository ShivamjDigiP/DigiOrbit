import { generate } from "@/lib/llm";
import { AI_KEY_ENV, aiKey } from "@/lib/llm/keys";

// One small interface for every model provider. Bedrock is the real one (Converse API over fetch, a Bedrock API key from
// the environment). The existing Gemini/Groq chain is wrapped as a development fallback only: it is never used in
// production unless AI_ALLOW_DEV_PROVIDER=1 (decision D5: no real employee data to free-tier providers).
export type LlmRequest = { system: string; prompt: string; maxTokens: number };
export type LlmResult = { text: string; inTokens: number; outTokens: number; model: string };

export interface AiProvider {
  id: "bedrock" | "dev";
  model: string;
  available(): Promise<boolean>;
  generate(req: LlmRequest): Promise<LlmResult>;
  // millionths of a dollar for one call
  cost(inTokens: number, outTokens: number): number;
}

// US dollars per million tokens (= micro-dollars per token). Estimates: check the Bedrock pricing page for your region.
const PRICES: Record<string, [number, number]> = {
  "amazon.nova-micro-v1:0": [0.035, 0.14],
  "amazon.nova-lite-v1:0": [0.06, 0.24],
  "anthropic.claude-3-haiku-20240307-v1:0": [0.25, 1.25],
  "anthropic.claude-3-5-haiku-20241022-v1:0": [0.8, 4],
};
const FALLBACK_PRICE: [number, number] = [0.8, 4]; // unknown model: assume a mid price so the cap errs on the safe side

export const DEFAULT_BEDROCK_MODEL = "amazon.nova-micro-v1:0";
const TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS ?? 30_000);

export function bedrockCost(model: string, inTokens: number, outTokens: number): number {
  // strip a cross-region inference profile prefix (us., eu., apac.) when pricing
  const [pin, pout] = PRICES[model] ?? PRICES[model.replace(/^[a-z]{2,4}\./, "")] ?? FALLBACK_PRICE;
  return Math.ceil(inTokens * pin + outTokens * pout);
}

export function bedrockProvider(env: NodeJS.ProcessEnv = process.env): AiProvider {
  const model = env.BEDROCK_MODEL_ID || DEFAULT_BEDROCK_MODEL;
  return {
    id: "bedrock",
    model,
    available: async () => Boolean(env.AWS_BEARER_TOKEN_BEDROCK),
    cost: (i, o) => bedrockCost(model, i, o),
    async generate(req) {
      const token = env.AWS_BEARER_TOKEN_BEDROCK;
      if (!token) throw new Error("AWS_BEARER_TOKEN_BEDROCK is not set");
      const region = env.BEDROCK_REGION || "us-east-1";
      const res = await fetch(`https://bedrock-runtime.${region}.amazonaws.com/model/${encodeURIComponent(model)}/converse`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({
          system: [{ text: req.system }],
          messages: [{ role: "user", content: [{ text: req.prompt }] }],
          inferenceConfig: { maxTokens: req.maxTokens, temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`Bedrock ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const body = (await res.json()) as { output?: { message?: { content?: { text?: string }[] } }; usage?: { inputTokens?: number; outputTokens?: number } };
      const text = (body.output?.message?.content ?? []).map((c) => c.text ?? "").join("").trim();
      if (!text) throw new Error("Bedrock returned no text");
      return { text, inTokens: body.usage?.inputTokens ?? 0, outTokens: body.usage?.outputTokens ?? 0, model };
    },
  };
}

// Development only: the existing Gemini/Groq chain from lib/llm. Free tier, so cost is recorded as zero.
export function devProvider(env: NodeJS.ProcessEnv = process.env): AiProvider {
  return {
    id: "dev",
    model: "gemini/groq chain",
    async available() {
      if (env.NODE_ENV === "production" && env.AI_ALLOW_DEV_PROVIDER !== "1") return false;
      try {
        return Boolean((await aiKey("gemini")) || (await aiKey("groq")));
      } catch {
        return Boolean(env[AI_KEY_ENV.gemini] || env[AI_KEY_ENV.groq]);
      }
    },
    cost: () => 0,
    async generate(req) {
      const reply = await generate(req.system, [{ role: "user", parts: [{ text: req.prompt }] }], []);
      const text = (reply.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("").trim();
      if (!text) throw new Error("The model returned no text");
      return { text, inTokens: Math.ceil((req.system.length + req.prompt.length) / 4), outTokens: Math.ceil(text.length / 4), model: "dev-chain" };
    },
  };
}

let override: AiProvider | null | undefined; // tests
export const setProviderOverride = (p: AiProvider | null | undefined) => {
  override = p;
};

// AI_PROVIDER = bedrock | dev | none forces one; otherwise Bedrock when configured, else the dev chain, else none.
export async function pickProvider(env: NodeJS.ProcessEnv = process.env): Promise<AiProvider | null> {
  if (override !== undefined) return override;
  const want = (env.AI_PROVIDER || "").toLowerCase();
  if (want === "none") return null;
  const candidates = want === "dev" ? [devProvider(env)] : want === "bedrock" ? [bedrockProvider(env)] : [bedrockProvider(env), devProvider(env)];
  for (const p of candidates) if (await p.available()) return p;
  return null;
}
