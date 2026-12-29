// Makes public/report-shell.js: the page that a published report is written into, with every script, font and picture inside it.
// `npm run build` and `npm run dev` run this first, so a change to the app always reaches published reports.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const A = "public";
const SMALL = "scripts/shell-images"; // smaller copies of the background photos, used here in place of the full-size ones
const JS = ["host.js", "stats.js", "insights.js", "book.js", "engine.js", "sample.js", "charts.js", "plates.js", "focus.js", "brand.js", "app.js", "folio.js"];
const read = (f) => readFileSync(path.join(A, f), "utf8");
const TYPE = { woff2: "font/woff2", webp: "image/webp", png: "image/png" };

function uri(f) {
  const small = path.join(SMALL, path.basename(f));
  const type = TYPE[f.split(".").pop()];
  if (!type) throw new Error(`Unknown file type in the css: ${f}`);
  return `data:${type};base64,${readFileSync(existsSync(small) ? small : path.join(A, f)).toString("base64")}`;
}
const css = (f) => read(f).replace(/url\((["']?)(?!data:)([^)"']+)\1\)/g, (_, _q, u) => `url(${uri(path.posix.join(path.posix.dirname(f), u))})`);
const esc = (s) => s.replace(/<(?=!--|\/?script)/gi, "\\x3c");

let h = read("index.html");
h = h.replace(/<link rel="(?:apple-touch-icon|icon|manifest)"[^>]*>/g, "");
h = h.replace(/<title>[\s\S]*?<\/title>/, () => "<title><!--REPORT-TITLE--></title>");
h = h.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, f) => `<style>\n${css(f)}\n</style>`);
const at = h.indexOf('<script src="');
const tags = /^(?:<script src="[^"]+"><\/script>\s*)+/.exec(h.slice(at))[0];
h = h.slice(0, at) + "<!--REPORT-DATA-->\n" + JS.map((f) => `<script>\n${esc(read(f))}\n</script>\n`).join("") + h.slice(at + tags.length);
h = h.replace("<head>", () => "<head>\n<!-- A published Sightline report: read only. Readers can ask Claude inside the page when the file is hosted on a Sightline server (public/published/). -->\n");

const left = [...h.replace(/<script>[\s\S]*?<\/script>/g, "").matchAll(/(?:src|href)="(?!#|data:|https:)([^"]+)"/g)].map((m) => m[1]);
if (left.length) throw new Error(`A published report would still need: ${left.join(", ")}`);
const v = createHash("sha256").update(h).digest("hex").slice(0, 12);
const text = JSON.stringify(h).replaceAll("</", "<\\/").replaceAll("<!--", "<\\u0021--").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
const out = `/* made by scripts/build-shell.mjs from the app: do not edit */\nwindow.SightlineShell={v:"${v}",html:${text}};\n`;
writeFileSync(path.join(A, "report-shell.js"), out);
console.log(`report-shell.js ${v} ${(Buffer.byteLength(out) / 1e6).toFixed(2)} MB`);
