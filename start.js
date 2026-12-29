/* Starts the built app: `npm start` here, `node start.js` on Azure. */
const fs = require("node:fs");
const path = require("node:path");

const here = __dirname;
const packaged = fs.existsSync(path.join(here, "server.js")); // true inside the zip that goes to Azure
if (!packaged) {
  for (const f of [".env.local", ".env"]) if (fs.existsSync(path.join(here, f))) process.loadEnvFile(path.join(here, f));
}
const azure = Boolean(process.env.WEBSITE_SITE_NAME);
if (!azure && !process.env.SIGHTLINE_DATA_DIR) process.env.SIGHTLINE_DATA_DIR = path.join(here, "data");
// App Service sets HOSTNAME to the container's name, so it is replaced. On a computer, only that computer can connect.
process.env.HOSTNAME = process.env.SIGHTLINE_HOST || (azure ? "0.0.0.0" : "127.0.0.1");
if (!azure) process.env.PORT ||= "3000";

const server = packaged ? path.join(here, "server.js") : path.join(here, ".next", "standalone", "server.js");
if (!fs.existsSync(server)) {
  console.error("Run `npm run build` first.");
  process.exit(1);
}
require(server);
