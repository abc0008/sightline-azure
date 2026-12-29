/*
 * One question to Claude. The page sends the computed summary and column names, never the rows.
 * The answer can take a minute. App Service closes a connection that stays silent for about four minutes, so
 * this sends a space every ten seconds until the answer is ready; spaces before JSON are ignored by the reader.
 */
import { ask, parseJson, type Picture } from "@/lib/claude";
import { fail, HttpError, isObject, readJson, requireUser } from "@/lib/http";
import { countRequest } from "@/lib/limit";
import { provider } from "@/lib/settings";

export const dynamic = "force-dynamic";
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PROMPT = 600_000;
const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

function pictures(v: unknown): Picture[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 1) throw new HttpError(400, "image_rejected");
  return v.map((p: unknown) => {
    const type = isObject(p) ? TYPES.find((t) => t === p.media_type) : undefined;
    if (!isObject(p) || !type || typeof p.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(p.data)) throw new HttpError(400, "image_rejected");
    return { media_type: type, data: p.data };
  });
}

export async function POST(req: Request) {
  try {
    const user = requireUser(req);
    if (!provider()) throw new HttpError(503, "capability_disabled");
    const body = await readJson(req, MAX_BYTES);
    if (!isObject(body) || typeof body.prompt !== "string" || !body.prompt.trim()) throw new HttpError(400, "bad_request");
    if (body.prompt.length > MAX_PROMPT) throw new HttpError(413, "too_large");
    const question = { prompt: body.prompt, json: body.json === true, images: pictures(body.images) };
    countRequest(user);

    const stop = new AbortController();
    req.signal.addEventListener("abort", () => stop.abort(), { once: true });
    const enc = new TextEncoder();
    let beat: ReturnType<typeof setInterval> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      async start(out) {
        beat = setInterval(() => out.enqueue(enc.encode(" ")), 10_000);
        let answer: unknown;
        try {
          const text = await ask(question, stop.signal);
          answer = question.json ? { json: parseJson(text) } : { text };
        } catch (e) {
          answer = await fail(e).json();
        }
        clearInterval(beat);
        if (stop.signal.aborted) return;
        out.enqueue(enc.encode(JSON.stringify(answer)));
        out.close();
      },
      cancel() {
        clearInterval(beat);
        stop.abort(); // the reader pressed Stop or closed the page
      },
    });
    return new Response(stream, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
  } catch (e) {
    return fail(e);
  }
}
