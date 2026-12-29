/* Who is asking, and safe reading of what they sent. */
import { createHash } from "node:crypto";
import { authMode } from "./settings";

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, readonly reason?: string) {
    super(code);
  }
}

/**
 * The signed-in user's id, or null.
 * App Service writes x-ms-client-principal-id after it has checked the sign-in, and removes any copy a caller sends.
 * It does so only while its authentication is on, so the header is ignored unless App Service says that it is.
 */
export function userId(req: Request): string | null {
  const mode = authMode();
  if (mode === "single") return "local";
  if (mode === "off" || !/^true$/i.test(process.env.WEBSITE_AUTH_ENABLED ?? "")) return null;
  return req.headers.get("x-ms-client-principal-id")?.trim() || null;
}

/** The user's id as the page sees it. The page labels what the browser keeps with it, so the next person to sign in does not get it. */
export const pageId = (user: string) => createHash("sha256").update(`sightline:${user}`).digest("hex").slice(0, 32);

/**
 * Signed in, and sent by this app's own page: another site cannot add the x-sightline header.
 * The page also says whose it is. If someone else has signed in since it opened, its reports must not go to their account.
 */
export function requireUser(req: Request): string {
  if (req.headers.get("x-sightline") !== "1") throw new HttpError(403, "not_allowed");
  const id = userId(req);
  if (!id) throw new HttpError(401, "session_expired");
  const opened = req.headers.get("x-sightline-user");
  if (opened !== null && opened !== pageId(id)) throw new HttpError(401, "session_expired");
  return id;
}

export async function readJson(req: Request, maxBytes: number): Promise<unknown> {
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes) throw new HttpError(413, "too_large");
  const reader = req.body?.getReader();
  if (!reader) throw new HttpError(400, "bad_request");
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, "too_large");
    }
    parts.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new HttpError(400, "bad_request");
  }
}

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function fail(e: unknown) {
  if (e instanceof HttpError) return reply({ error: { code: e.code, reason: e.reason } }, e.status);
  console.error("[sightline]", e instanceof Error ? `${e.name}: ${e.message}` : e);
  return reply({ error: { code: "failed" } }, 500);
}
