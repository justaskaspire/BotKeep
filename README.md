# BotKeep Manager

BotKeep Manager is a private Telegram dashboard for checking and controlling one app: `just.a.bot`. It runs on Cloudflare Workers.

## What you can ask it to do

- `/start` or `/help` — open the dashboard.
- `/status` — see whether your app is running and understand any warnings.
- `/logs` — read recent app activity in a cleaner format.
- `/sftp` — test the SFTP connection and inspect the account starting directory without changing files.
- `/temp` or `/storage` — inspect `/temp` over SFTP, including total size and the largest regular files, without changing files.
- `/clear-temp` — preview and, after confirmation, delete recognized temporary media files inside `/temp` only when BotKeep confirms the app is stopped.
- `/storage` — check disk space when Botkeep provides those details.
- `/resources` — check processor and memory use when Botkeep provides those details.
- `/github` or `/update` — see the newest commit in your GitHub repository.
- `/pull` — ask Botkeep to restart and pull the newest code, if “Pull on start” is enabled.
- `/deploy` — see how to deploy through the Botkeep dashboard.
- `/restart`, `/stop`, `/startbot` — control your app after confirming the action.

## How the project is organized

- `src/index.js` starts the Cloudflare Worker.
- `src/app.js` handles Telegram messages and talks to Botkeep and GitHub.
- `src/botkeep/formatter.js` turns Botkeep replies and structured logs into clear Telegram messages.

## Clear messages, not raw data

The manager keeps JSON for communication between services, but it should not show raw JSON to you in Telegram. It translates technical field names into everyday English, explains warnings, formats dates and uptime, and hides private or internal fields. If Botkeep does not provide a measurement, the manager says it is unavailable instead of making one up.

Some technical details in console logs may still need technical interpretation. The manager will format structured log entries where possible, while preserving the meaning of the original message.

## Privacy and access

The manager only responds in the configured private Telegram chat. It can also restrict access to one Telegram user. It does not keep a chat history. Store credentials as Cloudflare Worker secrets and never add real credentials to GitHub.

## Cloudflare setup

Required secrets:

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`
- `BOTKEEP_API_KEY`
- `SFTP_USERNAME` — BotKeep SFTP username (Worker secret).
- `SFTP_PASSWORD` — BotKeep SFTP password (Worker secret).

Required settings:

- `ALLOWED_TELEGRAM_CHAT_ID`
- `ALLOWED_TELEGRAM_USER_ID`
- `BOTKEEP_API_BASE_URL` — use `https://api.botkeep.cloud`.
- `GITHUB_REPOSITORY` — optional; defaults to `justaskaspire/just.a.bot`.
- `GITHUB_BRANCH` — optional; defaults to `main`.

For local development, copy `.dev.vars.example` to `.dev.vars` and fill in your own local values. Never commit the filled-in file.

## Check and deploy

```sh
npm install
npm run check
npm run deploy
```

Set the Telegram webhook to:

`https://<your-worker-subdomain>.workers.dev/telegram/webhook`

Use the same webhook secret that you saved as `TELEGRAM_WEBHOOK_SECRET`.

## Important behavior

- The manager connects only to Botkeep's official secure API host.
- A successful start, stop, or restart message means Botkeep accepted the request. It does not guarantee the app has reached that state; check `/status`.
- Storage and processor/memory measurements are shown only when Botkeep actually supplies them.
- `/deploy` explains the supported dashboard process. It does not start a deployment by itself.
- `/pull` sends a restart request. Botkeep pulls the newest GitHub code only when “Pull on start” is enabled in the app's GitHub settings.


## Temporary storage inspection

The `/temp` and `/storage` commands inspect only the verified `/temp` directory. The scan is read-only, bounded to 600 entries and 6 directory levels, counts regular files only, reports the largest files, and skips symbolic links or entries whose file type cannot be confirmed. It does not open file contents, follow links, or delete/modify anything. If the scan reaches its safety limits, the result is labelled partial.

## SFTP diagnostic

The manager uses the Workers-native `edgeport` SFTP client. Configure `SFTP_USERNAME` and `SFTP_PASSWORD` as Worker secrets. The default server is `node18.botkeep.cloud:2039`; optional `SFTP_HOST` and `SFTP_PORT` variables can override it. The `/sftp` command only authenticates and lists the starting directory. It does not modify or delete files. Temporary-file cleanup is intentionally not enabled until the actual SFTP directory layout and safe temporary paths have been verified.
