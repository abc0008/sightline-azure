// next build leaves public/ and the static files out of the standalone folder. This adds them, and removes any .env file.
import { cpSync, copyFileSync, readdirSync, rmSync } from "node:fs";
const out = ".next/standalone";
rmSync(`${out}/public`, { recursive: true, force: true });
cpSync("public", `${out}/public`, { recursive: true });
cpSync(".next/static", `${out}/.next/static`, { recursive: true });
copyFileSync("start.js", `${out}/start.js`);
// The image library is not used, and its files only run on the kind of computer that made the build.
for (const f of ["node_modules/@img", "node_modules/sharp"]) rmSync(`${out}/${f}`, { recursive: true, force: true });
for (const f of readdirSync(out)) if (f.startsWith(".env") || ["data", "dist", "tests", "sample-workbooks"].includes(f)) rmSync(`${out}/${f}`, { recursive: true, force: true });
console.log(`Ready in ${out}`);
