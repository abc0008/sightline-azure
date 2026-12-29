/* A simple cap on Claude requests per user. It counts in this server's memory: with several instances, each counts its own. */
import { HttpError } from "./http";
import { requestsPerDay, requestsPerMinute } from "./settings";

const seen = new Map<string, number[]>();
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export function countRequest(user: string) {
  const now = Date.now();
  if (seen.size > 5000) for (const [k, t] of seen) if (now - t[t.length - 1] > DAY) seen.delete(k);
  const times = (seen.get(user) ?? []).filter((t) => now - t < DAY);
  if (times.length >= requestsPerDay()) throw new HttpError(429, "rate_limited", "usage_limit");
  if (times.filter((t) => now - t < MINUTE).length >= requestsPerMinute()) throw new HttpError(429, "rate_limited");
  times.push(now);
  seen.set(user, times);
}
