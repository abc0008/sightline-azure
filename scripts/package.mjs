// Makes dist/sightline-azure.zip, the file that goes to App Service. Run it with `npm run package`.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
const zip = path.resolve("dist/sightline-azure.zip");
mkdirSync("dist", { recursive: true });
rmSync(zip, { force: true });
try {
  execFileSync("zip", ["-q", "-r", "-X", zip, "."], { cwd: ".next/standalone", stdio: "inherit" });
} catch {
  console.error("The zip command is needed. On Windows, zip the CONTENTS of .next/standalone yourself.");
  process.exit(1);
}
console.log(`${path.relative(process.cwd(), zip)}  ${(statSync(zip).size / 1e6).toFixed(1)} MB`);
