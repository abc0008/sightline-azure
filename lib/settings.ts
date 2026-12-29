/* Every setting the server reads. .env.example explains each one. */
import path from "node:path";

// A name left blank in .env.local or in the portal means "not set". The Claude libraries would take a blank key as a key.
for (const k of Object.keys(process.env)) if (/^ANTHROPIC_/.test(k) && !process.env[k]) delete process.env[k];

const flag = (v: string | undefined) => /^(1|true|yes)$/i.test(v ?? "");
const whole = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

export const onAzure = () => Boolean(process.env.WEBSITE_SITE_NAME);

export type AuthMode = "easyauth" | "single" | "off";
/** easyauth: Microsoft sign-in by App Service. single: one user, for your own computer. off: nobody is signed in. */
export function authMode(): AuthMode {
  const v = process.env.SIGHTLINE_AUTH?.trim().toLowerCase();
  if (v === "easyauth" || v === "single" || v === "off") return v;
  return onAzure() ? "easyauth" : "single";
}

export function dataDir() {
  return process.env.SIGHTLINE_DATA_DIR || (onAzure() ? "/home/data/sightline" : path.join(process.cwd(), "data"));
}

export type Provider = "anthropic" | "foundry" | null;
export function provider(): Provider {
  if (process.env.ANTHROPIC_FOUNDRY_RESOURCE) return "foundry";
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || flag(process.env.CLAUDE_USE_PROFILE)) return "anthropic";
  return null;
}

export const model = () => process.env.CLAUDE_MODEL || "claude-opus-5-6";

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];
export const effort = (): Effort => EFFORTS.find((e) => e === process.env.CLAUDE_EFFORT) ?? "medium";

export const requestsPerMinute = () => whole(process.env.CLAUDE_REQUESTS_PER_MINUTE, 20);
export const requestsPerDay = () => whole(process.env.CLAUDE_REQUESTS_PER_DAY, 500);
