# BotKeep Manager

Private Telegram dashboard for the Botkeep workload `just.a.bot`, running on Cloudflare Workers.

## Commands

- `/start` — open the dashboard
- `/status` — workload status
- `/logs` — recent logs
- `/storage` — storage details, when provided by the API
- `/resources` — CPU and memory details, when provided by the API
- `/github`, `/update` — show the latest commit on the configured GitHub repository and branch
- `/deploy` — show Botkeep's documented GitHub deployment steps
- `/restart`, `/stop`, `/startbot` — control the workload (confirmation required)

The bot only responds in the configured private Telegram chat and optionally checks the Telegram user ID. It does not store chat history.

## Cloudflare configuration

Required Worker secrets:

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`
- `BOTKEEP_API_KEY`

Required Worker variables:

- `ALLOWED_TELEGRAM_CHAT_ID`
- `ALLOWED_TELEGRAM_USER_ID`
- `BOTKEEP_API_BASE_URL` — currently `https://api.botkeep.cloud`
- `GITHUB_REPOSITORY` — optional; defaults to `justaskaspire/just.a.bot`
- `GITHUB_BRANCH` — optional; defaults to `main`

The API key and Telegram credentials must remain secrets. Never put them in source files or commit them.

## Deploy

```sh
npm install
npm run check
npx wrangler login
npm run deploy
```

After deployment, register the Telegram webhook at:

`https://<worker-subdomain>.workers.dev/telegram/webhook`

Use Telegram's `setWebhook` method and set its `secret_token` to the same value as `TELEGRAM_WEBHOOK_SECRET`.

## Local development

Copy `.dev.vars.example` to `.dev.vars`, fill in test credentials, then run:

```sh
npm install
npm run check
npm run dev
```

Never commit `.dev.vars`.

## Notes

- Botkeep requests are restricted to the official HTTPS API origin.
- Storage and live CPU/RAM usage are shown only when the API returns those fields. Missing metrics are reported honestly.
- A successful start/stop/restart response is an acknowledgement, not proof the workload reached its target state; check `/status`.
- GitHub commit checks use the public GitHub REST API and do not require a GitHub token for this public repository.
- `/deploy` is guidance only. Botkeep's published GitHub guide describes selecting and applying a revision in the dashboard; it does not document a supported Developer API endpoint for triggering that GitHub import/deployment. The manager therefore does not pretend a deployment was triggered.
