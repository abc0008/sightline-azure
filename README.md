# Sightline

Sightline is a canvas where a financial analyst builds and refines the story in the numbers. Upload a workbook, review the draft report, edit it by hand or with Claude, then publish a locked version for readers.

This repository is the full app as a Next.js project for Azure App Service. It does not need claude.ai: every script, font and picture is in this repository, and the page talks only to its own server.

![A Sightline report open on its first page: a chart of what moved net income on the left, and the headline, cause and next step on the right](docs/images/report.jpg)

*Cedar Ridge Bank is an invented bank, and its figures are made up.*

**Contents:** [Quick start](#quick-start) · [What it does](#what-it-does) · [How it fits together](#how-it-fits-together) · [What leaves the computer](#what-leaves-the-users-computer) · [Deploy to Azure](#deploy-to-azure-app-service) · [Settings](#settings) · [Server routes](#server-routes) · [Change the code](#change-the-code) · [Troubleshooting](#troubleshooting) · [Known limits](#known-limits)

The same diagrams, with more explanation, are in [docs/how-sightline-works.html](docs/how-sightline-works.html). GitHub shows that file as code, so download it and open it in a browser.

## Quick start

You need Node 22 or later (24 LTS is a good choice).

```bash
git clone https://github.com/abc0008/sightline-azure.git
cd sightline-azure
npm install
npm run build
npm start          # http://localhost:3000
```

Press **Use my data** and choose a file from `sample-workbooks/`. **The budget columns in both workbooks are made up.** Reports, editing, saving and publishing work now. To add the Claude features:

```bash
cp .env.example .env.local    # then fill in one of the two Claude connections
npm start
```

## What it does

![The analyst uploads, chooses a focus, reviews, refines and publishes; readers open a locked copy](docs/images/work.png)

| Step | What the user can do |
|---|---|
| Upload | Drop an Excel, CSV or text file, or paste a table. Sightline finds the periods, line items, segments, budget and forecast, and reads workbooks of 10-Q tables |
| Focus | Choose one or more comparisons (month or quarter, year over year, budget), areas to concentrate on, and the page order. **Let AI decide** is the default order; **Standard order** follows a fixed variance-review sequence |
| Review | Turn the pages of the book or scroll the full report. **Show the numbers** and **Why this finding?** show the figures behind each page |
| Refine | Edit any text by typing, or use **Edit with Claude** on one section. The change stays in that section and its twin in the full report |
| Publish | Save the report as one locked HTML file, or as PDF, PowerPoint or Excel |

### How Claude's wording is checked

![Claude's draft goes through a figure check; sentences with an unknown figure are left out, and the user accepts or discards the rest](docs/images/claude.png)

The figures are computed by the app, never by Claude. Each sentence Claude writes is compared with the computed figures. A sentence with a figure that is not in the report is left out, and the user is told. In **Edit with Claude**, the suggestion appears beside the current text and changes nothing until the user accepts it; **Undo** is then available for ten seconds.

Without a Claude connection, reports still have Sightline's own computed headlines and explanations.

## How it fits together

![The app calls host.js, which calls three server routes; those use App Service sign-in, Claude and lasting storage](docs/images/parts.png)

The page is plain HTML, CSS and JavaScript in `public/`, with no framework. Next.js serves it and runs the routes in `app/api/`. **`public/host.js` is the only link between the two**, so a different sign-in, database or Claude gateway needs no change to the report code.

| Path | What it is |
|---|---|
| `public/index.html`, `app.js`, `folio.js`, `folio.css` | The page, its behavior and the book |
| `public/ingest.js`, `semantics.js`, `filing.js`, `worker.js` | Reading a workbook, in a background worker |
| `public/bank.js`, `pages.js`, `charts.js`, `plates.js` | How a workbook becomes findings and drawings |
| `public/focus.js` | The focus and page order choices |
| `public/host.js` | The link to the server |
| `public/report-shell.js` | The published report, built by `scripts/build-shell.mjs`. **Do not edit it** |
| `app/api/`, `lib/` | The server: routes, sign-in, limits, storage and the Claude call |
| `start.js` | Starts the built app, on a computer and on Azure |
| `tests/server.test.mjs` | Server tests against a stand-in for Claude |

Three design choices explain most of the code:

- **The workbook is read in the browser.** Rows never reach the server, at the cost of a file size limit that depends on the device.
- **A published report is one file.** It opens from a disk, an email or a server, at the cost of about 3 MB for each report.
- **Saved reports are JSON files by default.** One web app needs no database. `lib/store.ts` has three functions to replace when you want one.

## What leaves the user's computer

![Workbook rows stay in the browser; a computed summary goes to Claude, and findings and edits go to saved reports](docs/images/data.png)

- **The workbook's rows** are read in the browser and are never uploaded.
- **Claude** gets the computed summary, the column names, the text being edited and the user's question. Names of groups, such as branches or segments, are replaced by numbered stand-ins unless the user turns them on. A house-style screenshot is sent only if the user chooses one.
- **A saved report** has its findings, figures and edits, not the rows. The files are under `/home/data/sightline` on the web app, readable by anyone with admin access to the web app.
- **The server log** records Claude errors, never prompts or figures.

## Deploy to Azure App Service

**1. Create the web app** (Linux, Node). To see which Node versions are offered, run `az webapp list-runtimes --os-type linux`.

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

**4. Build and send it.**

```bash
npm install
npm run package
az webapp deploy --resource-group sightline-rg --name <app-name> --src-path dist/sightline-azure.zip --type zip
```

Open `https://<app-name>.azurewebsites.net`. For later changes, repeat step 4, or use the workflow in `.github/workflows/azure-deploy.yml`, which runs only when you start it from the Actions tab. For App Service's Health check, use `/api/health`.

### What a user gets with each setup

![Signed in and Claude configured: everything works. Not signed in: browser only. No Claude: all but Claude](docs/images/setup.png)

## Settings

All settings are environment variables. Use `.env.local` on a computer, and **Settings > Environment variables** on Azure. Never commit a file with a key in it.

| Name | When empty | What it does |
|---|---|---|
| `ANTHROPIC_FOUNDRY_RESOURCE` | Not used | Name of the Foundry resource. If set, Foundry is used instead of the Anthropic API |
| `ANTHROPIC_FOUNDRY_API_KEY` | Managed identity | Key for that resource |
| `ANTHROPIC_API_KEY` | Not used | Key for the Anthropic API |
| `CLAUDE_USE_PROFILE` | Off | `true` uses the sign-in from `ant auth login` ([ant CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)) on your own computer |
| `CLAUDE_MODEL` | `claude-opus-5-6` | The model, or in Foundry the name of your deployment |
| `CLAUDE_EFFORT` | `medium` | `low`, `medium`, `high`, `xhigh` or `max` |
| `CLAUDE_REQUESTS_PER_MINUTE` | 20 | Limit for each user |
| `CLAUDE_REQUESTS_PER_DAY` | 500 | Limit for each user |
| `SIGHTLINE_AUTH` | `easyauth` on Azure, `single` elsewhere | `easyauth`: App Service signs people in. `single`: one user, no sign-in. `off`: nobody is signed in |
| `SIGHTLINE_DATA_DIR` | `/home/data/sightline` on Azure, `./data` elsewhere | Where saved reports go |
| `SIGHTLINE_HOST`, `PORT` | This computer only, 3000 | Off Azure only. Put sign-in in front before you set `0.0.0.0` |

## Server routes

The page is the only intended caller. `/api/claude` and `/api/store` need a signed-in user and the header `x-sightline: 1`, which another website cannot add to a request. The page also sends `x-sightline-user` with the id from `/api/status`. If someone else has signed in since the page opened, the server answers 401 and nothing is saved to the wrong account.

| Route | Method | Request | Reply |
|---|---|---|---|
| `/api/health` | GET | | `{"ok":true}` |
| `/api/status` | GET | | `{"app":"sightline","signedIn":true,"user":"<opaque id>","claude":true,"claudeConfigured":true}` |
| `/api/claude` | POST | `{"prompt":"...","json":false,"images":[]}` | `{"text":"..."}`, or `{"json":...}` when `json` is true |
| `/api/store` | GET | | `{"docs":[{"id":"...","data":{}}]}` |
| `/api/store/{id}` | PUT | The document, a JSON object | `{"ok":true}` |
| `/api/store/{id}` | DELETE | | `{"ok":true}` |

```bash
curl -s http://localhost:3000/api/claude \
  -H 'x-sightline: 1' -H 'content-type: application/json' \
  -d '{"prompt":"Reply with the word ready.","json":false}'
```

**Limits.** A request body can be 8 MB, and a prompt 600,000 characters with at most one picture (PNG, JPEG, WebP or GIF, as `{"media_type":"image/png","data":"<base64>"}`). A document id has 1 to 100 letters, digits, `_` or `-`. Each user can have 200 documents.

**Errors** look like `{"error":{"code":"rate_limited","reason":"usage_limit"}}`.

| Status | Code | Meaning |
|---|---|---|
| 400 | `bad_request`, `invalid_argument`, `image_rejected` | The request, the document id or the picture is not valid |
| 401 | `session_expired` | Nobody is signed in, or not the person who opened the page |
| 403 | `not_allowed` | The `x-sightline` header is missing |
| 413 | `too_large` | Over a size limit |
| 422 | `refused` | Claude declined the request |
| 429 | `rate_limited` | Over a limit. The reason `usage_limit` means the daily one |
| 499 | `cancelled` | The user stopped the request |
| 500, 502 | `failed`, `invalid_json` | The server or Claude failed. The log has the detail |
| 503 | `capability_disabled` | No Claude connection is set |
| 507 | `quota_exceeded` | The user has 200 documents |

> **Read the body, not only the status, on `/api/claude`.** An answer can take a minute, and App Service closes a silent connection after about four, so the server starts its reply early and sends a space every ten seconds. A failure after that point arrives as **status 200 with an `error` in the body**.

## Change the code

```bash
npm run dev         # restarts itself as you edit
npm run typecheck
npm run build
npm test            # needs a build first; uses a stand-in for Claude, so no key and no cost
```

1. Work on a branch and open a pull request.
2. Run the type check, the build and the tests.
3. After a change to `public/`, open both files in `sample-workbooks/`, then publish a report and open it. The build remakes `public/report-shell.js`, so published reports get your change too. Reports published earlier do not change.
4. Never commit real internal data, a published internal report or a key.

**To use a database,** replace `listDocs`, `putDoc` and `deleteDoc` in `lib/store.ts`. **To use another sign-in,** replace `userId` in `lib/http.ts`, and return an id that is stable and never reused. **To use another Claude gateway,** replace `ask` in `lib/claude.ts`.

**To host a published report** where readers can ask Claude follow-up questions, put the file in `public/published/` and deploy again. It opens at `/published/<file name>.html` for anyone who can sign in. From a computer or an email, the reader copies the question and figures instead.

## Troubleshooting

| What you see | What to check |
|---|---|
| The page does not come up on Azure | `az webapp log tail --resource-group sightline-rg --name <app-name>`. The startup command must be `node start.js` |
| `Run npm run build first.` | `npm start` needs a build |
| Claude features are missing | Open `/api/status`. `claudeConfigured: false` means no connection is set; `signedIn: false` means sign-in is off |
| Signed in, but `signedIn` is false on Azure | Authentication must be turned on in App Service itself. The server ignores the sign-in header otherwise |
| Claude answers fail | The server log has the status and message. In Foundry, check that `CLAUDE_MODEL` is the deployment name and that the managed identity has its role |
| **Saved on the server** never appears after an edit | Open `/api/status`. If `signedIn` is false, reports are kept only in this browser |
| A file is too large | The limit is 30 MB for text and 20 MB for Excel on a computer, 15 and 10 on a phone, and 12 and 8 on a device with little memory |

## Known limits

- On a browser that two people share, each person sees and saves only their own reports. The browser keeps a copy of the last signed-in person's reports until someone else signs in, so on a shared computer use separate browser profiles or clear the site's data. If a report says **Not saved on the server**, press Retry before another person signs in, because that browser copy is then removed.
- Each user keeps the 12 newest reports. Older ones are deleted from the server without a warning.
- If the same report is open in two windows, the last save wins.
- The limit on Claude requests is counted in memory. With several instances, each one counts separately, and a restart sets the count to zero.
- Saved reports are files. For audit trails, retention rules or many users, move them to a database.
- The Pinnacle logo is in the toolbar, cover and report, whichever bank's file is opened.
- This project has been tested on a computer. It has not yet been run on a real Azure web app, with real Microsoft sign-in or with a real Claude key.

## Differences from the claude.ai version

| In the artifact | Here |
|---|---|
| Claude, on the reader's account | `app/api/claude`: your key or managed identity stays on the server, with limits per user |
| Sign-in | App Service authentication (Microsoft Entra ID) |
| Reports, settings and brand kit saved to a Claude account | `app/api/store`: a private folder for each user, on App Service's lasting storage |
| Google Drive and Gmail buttons | Not included. They used claude.ai connectors |
| Reports already saved in Claude | They do not move by themselves. Open the workbook here again |

The rest of the app in `public/` is the same code as the artifact, apart from wording that spoke of claude.ai.
