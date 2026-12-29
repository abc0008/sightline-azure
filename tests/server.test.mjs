// Runs the built app against a stand-in for Claude: npm run build && npm test
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const asked = [];
let answer = '{"summary":"Fine."}';
let stopReason = "end_turn";
let status = 200;
let wait = 0;
let dropped = 0;
const claude = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", async () => {
    asked.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
    res.on("close", () => { if (!res.writableFinished) dropped++; });
    if (wait) await new Promise((r) => setTimeout(r, wait));
    if (res.destroyed) return;
    if (status !== 200) {
      res.writeHead(status, { "content-type": "application/json" });
      return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "no" } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type, o) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`);
    send("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", { index: 0, delta: { type: "text_delta", text: answer } });
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 5 } });
    send("message_stop", {});
    res.end();
  });
});

const dir = mkdtempSync(path.join(tmpdir(), "sightline-"));
// A copy away from the project, as on Azure: a file missing from the package would otherwise be found in node_modules here.
const site = path.join(dir, "site");
cpSync(".next/standalone", site, { recursive: true });
const running = [];
async function start(port, env) {
  const child = spawn(process.execPath, ["start.js"], {
    cwd: site,
    env: { PATH: process.env.PATH, HOME: dir, PORT: String(port), SIGHTLINE_HOST: "127.0.0.1", SIGHTLINE_DATA_DIR: path.join(dir, String(port)), ...env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderr.on("data", (d) => { child.log = (child.log ?? "") + d; });
  running.push(child);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) return { base, child }; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("the server did not start");
}
const own = { "x-sightline": "1" };
const post = (base, body, headers = {}, more = {}) =>
  fetch(`${base}/api/claude`, { method: "POST", headers: { ...own, "content-type": "application/json", ...headers }, body: JSON.stringify(body), ...more });

let local, bare, azure;
before(async () => {
  await new Promise((r) => claude.listen(4710, "127.0.0.1", r));
  const key = { ANTHROPIC_API_KEY: "test", ANTHROPIC_BASE_URL: "http://127.0.0.1:4710" };
  [local, bare, azure] = await Promise.all([
    start(4711, { ...key, CLAUDE_REQUESTS_PER_MINUTE: "12" }),
    start(4712, {}),
    start(4713, { ...key, WEBSITE_SITE_NAME: "x", WEBSITE_AUTH_ENABLED: "True" }),
  ]);
});
after(() => { running.forEach((c) => c.kill()); claude.close(); rmSync(dir, { recursive: true, force: true }); });

test("the page and its files are served, with the security headers", async () => {
  const r = await fetch(`${bare.base}/`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /host\.js/);
  assert.match(r.headers.get("content-security-policy"), /connect-src 'self'/);
  for (const f of ["app.js", "worker.js", "report-shell.js", "vendor/xlsx.core.min.js", "fonts/fonts.css", "folio/desk.webp"]) assert.equal((await fetch(`${bare.base}/${f}`)).status, 200, f);
});

test("an unknown address gives a plain 404", async () => {
  assert.equal((await fetch(`${bare.base}/nothing-here`)).status, 404);
});

test("without a key, Claude is off and saving works", async () => {
  const s = await (await fetch(`${bare.base}/api/status`)).json();
  assert.deepEqual([s.claude, s.signedIn], [false, true]);
  assert.equal((await post(bare.base, { prompt: "hi" })).status, 503);
});

test("JSON and text questions reach Claude with the right settings", async () => {
  answer = '```json\n{"summary":"Fine."}\n```';
  assert.deepEqual(await (await post(local.base, { prompt: "Write", json: true })).json(), { json: { summary: "Fine." } });
  const q = asked.at(-1);
  assert.equal(q.body.model, "claude-opus-5-6");
  assert.equal(q.body.output_config.effort, "medium");
  assert.equal(q.body.fallbacks, "default");
  assert.match(q.headers["anthropic-beta"], /server-side-fallback/);
  answer = "Rates fell.";
  assert.deepEqual(await (await post(local.base, { prompt: "Why?", images: [{ media_type: "image/png", data: "iVBORw0KGgo=" }] })).json(), { text: "Rates fell." });
  assert.equal(asked.at(-1).body.messages[0].content[0].type, "image");
});

test("each failure has the code the page knows", async () => {
  const code = async (body) => (await (await post(local.base, body)).json()).error.code;
  answer = "not json"; assert.equal(await code({ prompt: "a", json: true }), "invalid_json");
  stopReason = "refusal"; assert.equal(await code({ prompt: "a" }), "refused"); stopReason = "end_turn";
  status = 400; assert.equal(await code({ prompt: "a" }), "failed"); status = 200;
  assert.equal(await code({ prompt: "" }), "bad_request");
  assert.equal(await code({ prompt: "a", images: [{ media_type: "text/html", data: "x" }] }), "image_rejected");
});

test("Stop ends the request to Claude", async () => {
  wait = 3000; const n = dropped; const c = new AbortController();
  const p = post(local.base, { prompt: "slow" }, {}, { signal: c.signal }).then((r) => r.text());
  setTimeout(() => c.abort(), 500);
  await assert.rejects(p);
  await new Promise((r) => setTimeout(r, 700));
  wait = 0; assert.equal(dropped, n + 1);
});

test("a user who asks too often is slowed down", async () => {
  answer = "ok"; let last;
  for (let i = 0; i < 14; i++) last = await post(local.base, { prompt: "again" });
  assert.equal(last.status, 429);
  assert.equal((await last.json()).error.code, "rate_limited");
});

test("saved documents: write, list, delete, and no way out of the folder", async () => {
  const put = (id, body) => fetch(`${local.base}/api/store/${id}`, { method: "PUT", headers: { ...own, "content-type": "application/json" }, body });
  const list = async () => (await (await fetch(`${local.base}/api/store`, { headers: own })).json()).docs;
  assert.equal((await put("report-1", '{"type":"report"}')).status, 200);
  assert.deepEqual(await list(), [{ id: "report-1", data: { type: "report" } }]);
  assert.equal((await put(encodeURIComponent("../../x"), "{}")).status, 400);
  assert.equal((await put("big", `{"a":"${"x".repeat(9e6)}"}`)).status, 413);
  await fetch(`${local.base}/api/store/report-1`, { method: "DELETE", headers: own });
  assert.deepEqual(await list(), []);
});

test("on Azure: signed out gets nothing, each user sees only their own, other sites are refused", async () => {
  const as = (id) => ({ ...own, "x-ms-client-principal-id": id });
  assert.equal((await fetch(`${azure.base}/api/store`, { headers: own })).status, 401);
  assert.equal((await post(azure.base, { prompt: "a" })).status, 401);
  assert.equal((await fetch(`${azure.base}/api/store`, { headers: { "x-ms-client-principal-id": "a" } })).status, 403);
  await fetch(`${azure.base}/api/store/settings`, { method: "PUT", headers: as("ana"), body: '{"by":"Ana"}' });
  assert.equal((await (await fetch(`${azure.base}/api/store`, { headers: as("ana") })).json()).docs.length, 1);
  assert.equal((await (await fetch(`${azure.base}/api/store`, { headers: as("ben") })).json()).docs.length, 0);
  assert.equal(readdirSync(path.join(dir, "4713", "users")).length, 1);
});

test("on Azure with sign-in switched off, a made-up user header is ignored", async () => {
  const { base } = await start(4714, { WEBSITE_SITE_NAME: "x", WEBSITE_AUTH_ENABLED: "False" });
  assert.equal((await fetch(`${base}/api/store`, { headers: { ...own, "x-ms-client-principal-id": "a" } })).status, 401);
});

test("a page that one person opened cannot save to the next person's account", async () => {
  const as = (who, more = {}) => ({ ...own, "content-type": "application/json", "x-ms-client-principal-id": who, ...more });
  const id = async (who) => (await (await fetch(`${azure.base}/api/status`, { headers: as(who) })).json()).user;
  const [cara, dan] = [await id("cara"), await id("dan")];
  assert.match(cara, /^[0-9a-f]{32}$/);
  assert.notEqual(cara, dan);
  assert.equal(await (await fetch(`${azure.base}/api/status`)).json().then((s) => s.user), null);
  const save = (who, opened) => fetch(`${azure.base}/api/store/report-x`, { method: "PUT", headers: as(who, { "x-sightline-user": opened }), body: "{}" });
  assert.equal((await save("cara", cara)).status, 200);
  assert.equal((await save("dan", cara)).status, 401);
  assert.equal((await (await fetch(`${azure.base}/api/store`, { headers: as("dan") })).json()).docs.length, 0);
});
