# Botkeep Manager

A private Telegram control bot for one Botkeep application: `just.a.bot`.

Runtime: JavaScript on Cloudflare Workers. Telegram updates arrive through a webhook; no always-on server or polling loop is required.

## Current status

This is the initial secure scaffold. Botkeep's privacy policy confirms that personal Developer API keys can read or modify authorised customer resources and can be restricted to selected server/project access. Public Botkeep documentation does not currently publish the Developer API base URL, authentication format, endpoint paths or request schemas.

**Do not guess the API endpoints.** Until the API contract is confirmed, Botkeep commands return a clear "endpoint is not configured" message. The route map is deliberately configurable.

## Features

- Private Telegram webhook protected by Telegram's webhook-secret header.
- Allowlist by private chat ID, with optional Telegram user ID.
- Commands: `/status`, `/logs`, `/storage`, `/resources`, `/restart`, `/stop`, `/startbot`.
- Restart, stop and start require an inline confirmation.
- Credentials are read from Worker secrets, never source files.
- HTTPS-only Botkeep API requests and same-origin endpoint validation.
- No chat history or Botkeep responses are stored.

## Required settings

Worker secrets (set with `wrangler secret put NAME`):

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`
- `BOTKEEP_API_KEY`

Worker variables:

- `ALLOWED_TELEGRAM_CHAT_ID` — your private Telegram chat ID.
- `ALLOWED_TELEGRAM_USER_ID` — optional extra restriction to your Telegram user ID.
- `BOTKEEP_API_BASE_URL` — exact HTTPS API origin supplied by Botkeep.
- `BOTKEEP_AUTH_HEADER_NAME` — exact auth header (default `Authorization`).
- `BOTKEEP_AUTH_PREFIX` — exact auth prefix (default `Bearer `; may be empty if the API requires the raw key).
- `BOTKEEP_ROUTES_JSON` — verified route map.

## Route map

Add routes only after checking Botkeep's actual API documentation or receiving its exact contract from Botkeep support. The paths below are placeholders, not real Botkeep endpoints:

```json
{
  "status": { "method": "GET", "path": "/VERIFIED_STATUS_PATH" },
  "logs": { "method": "GET", "path": "/VERIFIED_LOGS_PATH" },
  "storage": { "method": "GET", "path": "/VERIFIED_STORAGE_PATH" },
  "resources": { "method": "GET", "path": "/VERIFIED_RESOURCES_PATH" },
  "restart": { "method": "POST", "path": "/VERIFIED_RESTART_PATH" },
  "stop": { "method": "POST", "path": "/VERIFIED_STOP_PATH" },
  "start": { "method": "POST", "path": "/VERIFIED_START_PATH" }
}
```

If an endpoint requires a server/project identifier or body, use the verified `path` or `body` field and the identifier for `just.a.bot` only. Do not configure account-wide or unrelated-resource routes.

## Deploy to Cloudflare

1. Install Node.js/npm, clone this repository and run `npm install`.
2. Run `npm run check`, then `npx wrangler login`.
3. Add secrets with `npx wrangler secret put TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` and `BOTKEEP_API_KEY`.
4. Set the non-secret variables in `wrangler.toml` or the Cloudflare Worker dashboard.
5. Deploy using `npm run deploy`.
6. Register the Telegram webhook at `https://YOUR-WORKER.workers.dev/telegram/webhook`, passing the same webhook secret as Telegram's `secret_token`.
7. Send `/start` to your Telegram bot.

Webhook registration uses Telegram's `setWebhook` method. Prefer an HTTPS POST with URL-encoded form data rather than putting the bot token in shell history.

## Local development

Copy `.dev.vars.example` to `.dev.vars`, add test credentials locally, then run:

```bash
npm install
npm run check
npm run dev
```

Never commit `.dev.vars`.

## Security

- Restrict the Botkeep Developer API key to read/write access for only `just.a.bot` if Botkeep supports server/project scoping.
- Configure read-only routes first; add write routes only after verifying their exact semantics.
- Logs are redacted for common credential patterns, but redaction is best-effort. Do not expose logs to other users.
- A successful API acknowledgement is not proof the application is ready; check its observed status afterwards.

## References

- [Botkeep documentation](https://botkeep.cloud/docs)
- [Botkeep hosting documentation](https://botkeep.cloud/docs/hosting)
- [Botkeep privacy policy and Developer API key permissions](https://botkeep.cloud/privacy)
- [Cloudflare Workers](https://developers.cloudflare.com/workers/)
- [Telegram Bot API](https://core.telegram.org/bots/api)
