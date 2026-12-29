/* The one place that talks to Claude: the Anthropic API, or Claude in Microsoft Foundry. */
import Anthropic from "@anthropic-ai/sdk";
import { AnthropicFoundry } from "@anthropic-ai/foundry-sdk";
import { DefaultAzureCredential, getBearerTokenProvider } from "@azure/identity";
import { HttpError } from "./http";
import { effort, model, provider } from "./settings";

export type Picture = { media_type: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; data: string };
export type Ask = { prompt: string; json: boolean; images: Picture[] };

const MAX_TOKENS = 32_000;
const JSON_ONLY = "Reply with one JSON value and nothing else: no introduction, no explanation and no code fence.";

let direct: Anthropic | undefined;
let foundry: AnthropicFoundry | undefined;

function foundryClient() {
  if (foundry) return foundry;
  const resource = process.env.ANTHROPIC_FOUNDRY_RESOURCE;
  const apiKey = process.env.ANTHROPIC_FOUNDRY_API_KEY;
  // Without a key, the web app's managed identity signs in, so there is no secret to store.
  foundry = apiKey
    ? new AnthropicFoundry({ resource, apiKey })
    : new AnthropicFoundry({ resource, azureADTokenProvider: getBearerTokenProvider(new DefaultAzureCredential(), "https://ai.azure.com/.default") });
  return foundry;
}

/** These models can decline a request by mistake; the API then answers with another model in the same call. */
const canFallBack = (m: string) => /^claude-(opus-5|fable-5|sonnet-5-[56])/.test(m);

export async function ask({ prompt, json, images }: Ask, signal: AbortSignal): Promise<string> {
  const host = provider();
  if (!host) throw new HttpError(503, "capability_disabled");
  const request = {
    model: model(),
    max_tokens: MAX_TOKENS,
    output_config: { effort: effort() },
    ...(json ? { system: JSON_ONLY } : {}),
    messages: [
      {
        role: "user" as const,
        content: [
          ...images.map((source) => ({ type: "image" as const, source: { type: "base64" as const, ...source } })),
          { type: "text" as const, text: prompt },
        ],
      },
    ],
  };
  try {
    let stop: string | null;
    let text: string;
    if (host === "anthropic" && canFallBack(request.model)) {
      direct ??= new Anthropic();
      const m = await direct.beta.messages
        .stream({ ...request, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }, { signal })
        .finalMessage();
      stop = m.stop_reason;
      text = m.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    } else {
      const client = host === "foundry" ? foundryClient() : (direct ??= new Anthropic());
      const m = await client.messages.stream(request, { signal }).finalMessage();
      stop = m.stop_reason;
      text = m.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    }
    if (stop === "refusal") throw new HttpError(422, "refused");
    if (stop === "max_tokens") throw new HttpError(502, json ? "invalid_json" : "failed");
    return text;
  } catch (e) {
    throw explain(e, images.length > 0);
  }
}

/** The page knows these codes and has a plain sentence for each. The detail goes to the server log, without the prompt. */
function explain(e: unknown, withPicture: boolean): unknown {
  if (e instanceof HttpError) return e;
  if (e instanceof Anthropic.APIUserAbortError) return new HttpError(499, "cancelled");
  if (e instanceof Anthropic.APIError) console.error(`[sightline] Claude: ${e.status ?? "no answer"} ${e.name}: ${e.message.slice(0, 300)}`);
  if (e instanceof Anthropic.RateLimitError) return new HttpError(429, "rate_limited");
  if (e instanceof Anthropic.BadRequestError && withPicture) return new HttpError(400, "image_rejected");
  if (e instanceof Anthropic.APIError && e.status === 529) return new HttpError(429, "rate_limited");
  if (e instanceof Anthropic.APIError) return new HttpError(502, "failed");
  return e;
}

/** The first JSON value in Claude's answer. */
export function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  for (const candidate of [t, t.slice(t.search(/[{[]/), Math.max(t.lastIndexOf("}"), t.lastIndexOf("]")) + 1)]) {
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      /* try the next one */
    }
  }
  throw new HttpError(502, "invalid_json");
}
