# Sightline

A canvas for a financial analyst to build and refine the story in the numbers: upload a workbook, review the draft, edit it by hand or with Claude, then publish a locked version.

This is the full app as a Next.js project. It does not need claude.ai. Every script, font and picture is in this folder, and the page talks only to its own server.

## Run it on your computer

You need Node 22 or later (24 LTS is a good choice).

```bash
npm install
cp .env.example .env.local   # optional: add a Claude connection
npm run build
npm start                    # http://localhost:3000
```

`npm run dev` restarts itself as you edit. `npm test` checks the built server against a stand-in for Claude, so it needs no key and costs nothing. The workbooks in `sample-workbooks/` are good first uploads. **The budget columns in both are made up.**

## Put it on Azure App Service

**1. Create the web app** (Linux, Node). See which Node versions are offered with `az webapp list-runtimes --os-type linux`.

```bash
az login
az group create --name sightline-rg --location eastus
az appservice plan create --name sightline-plan --resource-group sightline-rg --sku B1 --is-linux
az webapp create --resource-group sightline-rg --plan sightline-plan --name <app-name> --runtime "NODE:24-lts"
az webapp update --resource-group sightline-rg --name <app-name> --https-only true
az webapp config set --resource-group sightline-rg --name <app-name> --startup-file "node start.js"
az webapp config appsettings set --resource-group sightline-rg --name <app-name> --settings SCM_DO_BUILD_DURING_DEPLOYMENT=false
```

The last setting matters: the zip below is already built, and Azure must not try to build it again.

**2. Turn on sign-in before anyone uses it.** In the portal, open the web app, then **Settings > Authentication > Add identity provider > Microsoft**. Choose your own tenant only, and **Require authentication**. To admit only some people, open the app registration's enterprise application, set **Assignment required** to Yes and add them.

Until sign-in is on, the server refuses Claude requests and saved reports, so an open page cannot spend your Claude budget.

**3. Connect Claude.** Under **Settings > Environment variables**, add one of these:

- *Claude in Microsoft Foundry:* `ANTHROPIC_FOUNDRY_RESOURCE`, and `CLAUDE_MODEL` with the name of your deployment. Turn on the web app's managed identity (**Settings > Identity**) and give it the **Cognitive Services User** role on the Foundry resource, or set `ANTHROPIC_FOUNDRY_API_KEY`.
- *The Anthropic API:* `ANTHROPIC_API_KEY`. A Key Vault reference works as the value.

The default model is Claude Opus 5.6. It needs 30-day data retention at the provider. In Foundry, that model is hosted by Anthropic; if your policy asks for a model hosted on Azure or for no retention, use a Claude Opus 5.5 deployment and set `CLAUDE_MODEL` to its name.

**4. Build and send it.** `dist/sightline-azure.zip` is already built, so the first time you can skip the first line.

```bash
npm run package
az webapp deploy --resource-group sightline-rg --name <app-name> --src-path dist/sightline-azure.zip --type zip
```

Open `https://<app-name>.azurewebsites.net`. For later changes, repeat step 4, or use the GitHub workflow in `.github/workflows/`.

If the page does not come up, `az webapp log tail --resource-group sightline-rg --name <app-name>` shows why. For Health check, use `/api/health`.

## What took the place of Claude's hosting

| In the artifact | Here |
|---|---|
| Claude, on the reader's account | `app/api/claude`: your key or managed identity stays on the server, with limits per user |
| Sign-in | App Service authentication (Microsoft Entra ID) |
| Reports, settings and brand kit saved to a Claude account | `app/api/store`: a private folder for each user, on App Service's lasting storage |
| Ask Claude in a published report | Works when the file is in `public/published/` on this server. From a computer or an email, the reader copies the question and figures instead |
| Google Drive and Gmail buttons | Not included. They used claude.ai connectors |
| Reports already saved in Claude | They do not move by themselves. Open the workbook here again |

`public/host.js` is the only link between the page and these routes. The rest of the app in `public/` is the same code as the artifact, apart from wording that spoke of claude.ai.

## What leaves the user's computer

- The workbook is read in the browser and is never uploaded.
- Claude gets the computed summary, the column names and the user's question. Names of groups are replaced by numbered stand-ins unless the user turns them on.
- A saved report has its findings and figures, not the rows. These files are on the web app's own disk under `/home/data/sightline`, readable by anyone with admin access to the web app.
- The server log records Claude errors, never prompts or figures.

## Where things are

| | |
|---|---|
| `public/index.html`, `app.js`, `folio.js`, `folio.css` | The page, its behavior and the book |
| `public/bank.js`, `filing.js`, `pages.js`, `charts.js`, `plates.js` | How a workbook becomes findings and drawings |
| `public/report-shell.js` | The published report. Made by `scripts/build-shell.mjs` at every build: do not edit it |
| `app/api/`, `lib/` | The server |
| `start.js` | Starts the built app, here and on Azure |
| `.env.example` | Every setting |

## Known limits

- The limit on Claude requests is counted in memory. With several instances, each one counts separately.
- Saved reports are files. For audit trails, retention rules or many users, move them to a database: `lib/store.ts` has the three functions to replace.
- The Pinnacle logo is in the toolbar, cover and report, whichever bank's file is opened.
