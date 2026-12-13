# BotKeep Manager

A private Telegram dashboard for monitoring and controlling the Botkeep workload named `just.a.bot`. It runs on Cloudflare Workers.

## Telegram commands

- `/start` or `/help` — open the dashboard
- `/status` — check whether the workload is running
- `/logs` — read recent console output
- `/storage` — view storage information, when Botkeep provides it
- `/resources` — view CPU and memory information, when provided
- `/github` or `/update` — check the latest GitHub commit
- `/pull` — request a restart; pulling the latest revision depends on Botkeep's Pull on start setting
- `/deploy` — show the documented deployment steps
- `/restart`, `/stop`, `/startbot` — control the workload after confirmation

## Project layout

- `src/index.js` — small Cloudflare Worker entry point
- `src/app.js` — request routing and manager workflow
- `src/botkeep/formatter.js` — converts API responses into readable Telegram messages
- `src/telegram/`, `src/github/`, `src/security/`, `src/utils/` — reserved areas for the next focused extractions

## Plain-language output

BotKeep API responses are presented as readable labels and short explanations, not raw JSON. Missing CPU, memory, or storage measurements are reported as unavailable rather than guessed. Sensitive fields are omitted from normal status output.

## Access and privacy

The manager only responds in the configured private Telegram chat and can additionally restrict access to one Telegram user ID. It does not store chat history. Keep all credentials in Cloudflare Worker secrets; never commit them.

## Cloudflare configuration

Required secrets:
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`
- `BOTKEEP_API_KEY`

Required variables:
- `ALLOWED_TELEGRAM_CHAT_ID`
- `ALLOWED_TELEGRAM_USER_ID`
- `BOTKEEP_API_BASE_URL` — `https://api.botkeep.cloud`
- `GITHUB_REPOSITORY` — optional; defaults to `justaskaspire/just.a.bot`
- `GITHUB_BRANCH` — optional; defaults to `main`

## Local checks and deployment

```sh
npm install
npm run check
npx wrangler login
npm run deploy
```

Register the Telegram webhook at `https://<worker-subdomain>.workers.dev/telegram/webhook` and use the same secret configured as `TELEGRAM_WEBHOOK_SECRET`.

## Important limitations

- Botkeep requests are restricted to the official HTTPS API host.
- A successful start, stop, or restart response confirms that Botkeep accepted the request; it does not prove the workload reached the requested state. Check `/status`.
- `/storage` and `/resources` only show metrics actually returned by Botkeep.
- `/deploy` is guidance only. Botkeep's published workflow describes applying a repository revision in its dashboard; no supported Developer API endpoint for triggering that import/deployment is documented here.
- The `/pull` action maps to a restart. Pulling the newest GitHub revision requires Pull on start to be enabled in Botkeep.
