const MAX_TELEGRAM_TEXT = 3800;
const DEFAULT_AUTH_HEADER = "Authorization";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "botkeep-manager" });
    }

    if (request.method !== "POST" || url.pathname !== "/telegram/webhook") {
      return new Response("Not found", { status: 404 });
    }

    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
      return json({ ok: false, error: "Telegram configuration is incomplete" }, 500);
    }

    const suppliedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (!constantTimeEqual(suppliedSecret || "", env.TELEGRAM_WEBHOOK_SECRET)) {
      return new Response("Unauthorized", { status: 401 });
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON" }, 400);
    }

    try {
      if (update.message) {
        await handleMessage(update.message, env);
      } else if (update.callback_query) {
        await handleCallback(update.callback_query, env);
      }
    } catch (error) {
      console.error("Update handling failed:", safeError(error));
    }

    // Telegram should receive a fast acknowledgement; user-facing errors are
    // handled inside the message/callback handlers.
    return json({ ok: true });
  },
};

async function handleMessage(message, env) {
  const chatId = message.chat?.id;
  if (!isAllowed(message, env)) {
    if (chatId != null) await sendMessage(env, chatId, "Access denied.");
    return;
  }

  const text = (message.text || "").trim();
  if (!text.startsWith("/")) return;

  const command = text.split(/\\s+/, 1)[0].split("@")[0].toLowerCase();
  const chat = String(chatId);

  switch (command) {
    case "/start":
    case "/help":
      await sendMessage(env, chat, dashboardText(), dashboardKeyboard());
      break;
    case "/status":
      await runReadAction(env, chat, "status", "Application status");
      break;
    case "/logs":
      await runReadAction(env, chat, "logs", "Recent console logs", true);
      break;
    case "/storage":
      await runReadAction(env, chat, "storage", "Storage");
      break;
    case "/resources":
      await runReadAction(env, chat, "resources", "Resource usage");
      break;
    case "/restart":
      await askConfirmation(env, chat, "restart");
      break;
    case "/stop":
      await askConfirmation(env, chat, "stop");
      break;
    case "/startbot":
      await askConfirmation(env, chat, "start");
      break;
    default:
      await sendMessage(env, chat, "Unknown command. Use /start to open the dashboard.");
  }
}

async function handleCallback(query, env) {
  const message = query.message;
  if (!message || !isAllowed(message, env, query.from?.id)) {
    await answerCallback(env, query.id, "Access denied.");
    return;
  }

  const data = String(query.data || "");
  const chat = String(message.chat.id);

  if (data === "refresh") {
    await answerCallback(env, query.id, "Refreshing…");
    await runReadAction(env, chat, "status", "Application status");
    return;
  }

  if (data.startsWith("read:")) {
    const action = data.slice(5);
    const titles = { logs: "Recent console logs", storage: "Storage", resources: "Resource usage", status: "Application status" };
    if (!titles[action]) {
      await answerCallback(env, query.id, "Unknown action.");
      return;
    }
    await answerCallback(env, query.id, "Loading…");
    await runReadAction(env, chat, action, titles[action], action === "logs");
    return;
  }

  if (data.startsWith("ask:")) {
    const action = data.slice(4);
    if (!["restart", "stop", "start"].includes(action)) {
      await answerCallback(env, query.id, "Unknown action.");
      return;
    }
    await answerCallback(env, query.id);
    await askConfirmation(env, chat, action);
    return;
  }

  if (data.startsWith("cancel:")) {
    await answerCallback(env, query.id, "Cancelled.");
    await editMessage(env, chat, message.message_id, "Action cancelled.", dashboardKeyboard());
    return;
  }

  if (data.startsWith("confirm:")) {
    const action = data.slice(8);
    if (!["restart", "stop", "start"].includes(action)) {
      await answerCallback(env, query.id, "Unknown action.");
      return;
    }
    await answerCallback(env, query.id, "Sending request…");
    const result = await callBotkeep(env, action);
    const label = action === "start" ? "Start" : action[0].toUpperCase() + action.slice(1);
    const output = result.ok
      ? `Botkeep accepted the ${label.toLowerCase()} request. Check /status to verify the actual runtime state.`
      : `${label} request failed: ${result.message}`;
    await editMessage(env, chat, message.message_id, output, dashboardKeyboard());
  }
}

function isAllowed(message, env, callbackUserId) {
  const allowedChat = env.ALLOWED_TELEGRAM_CHAT_ID;
  const allowedUser = env.ALLOWED_TELEGRAM_USER_ID;
  if (!allowedChat || String(message.chat?.id) !== String(allowedChat)) return false;
  if (message.chat?.type !== "private") return false;
  const userId = callbackUserId ?? message.from?.id;
  if (allowedUser && String(userId) !== String(allowedUser)) return false;
  return true;
}

function dashboardText() {
  return [
    "BOTKEEP MANAGER",
    "",
    "Target: just.a.bot",
    "",
    "Read:",
    "/status — application status",
    "/logs — recent console logs",
    "/storage — storage information",
    "/resources — CPU and RAM",
    "",
    "Control:",
    "/restart — restart application",
    "/stop — stop application",
    "/startbot — start application",
    "",
    "Only the configured private Telegram chat/user is authorised.",
  ].join("\n");
}

function dashboardKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "📊 Status", callback_data: "refresh" },
        { text: "📜 Logs", callback_data: "read:logs" },
      ],
      [
        { text: "💾 Storage", callback_data: "read:storage" },
        { text: "⚙️ Resources", callback_data: "read:resources" },
      ],
      [
        { text: "🔄 Restart", callback_data: "ask:restart" },
        { text: "⏹ Stop", callback_data: "ask:stop" },
      ],
      [{ text: "▶️ Start", callback_data: "ask:start" }],
    ],
  };
}

async function askConfirmation(env, chatId, action) {
  const label = action === "start" ? "start" : action;
  await sendMessage(env, chatId, `Confirm: ${label} just.a.bot?`, {
    inline_keyboard: [[
      { text: "✅ Confirm", callback_data: `confirm:${action}` },
      { text: "Cancel", callback_data: `cancel:${action}` },
    ]],
  });
}

async function runReadAction(env, chatId, action, title, redact = false) {
  const result = await callBotkeep(env, action);
  if (!result.ok) {
    await sendMessage(env, chatId, `${title} unavailable: ${result.message}`);
    return;
  }

  let output;
  if (typeof result.data === "string") {
    output = result.data;
  } else {
    output = JSON.stringify(result.data, null, 2);
  }
  if (redact) output = redactSensitiveText(output);
  if (!output) output = "(Botkeep returned an empty response.)";
  await sendMessage(env, chatId, `${title}\n\n${output.slice(0, MAX_TELEGRAM_TEXT)}`);
}

async function callBotkeep(env, action) {
  if (!env.BOTKEEP_API_BASE_URL || !env.BOTKEEP_API_KEY) {
    return { ok: false, message: "Botkeep API base URL or API key is not configured." };
  }

  let routes;
  try {
    routes = JSON.parse(env.BOTKEEP_ROUTES_JSON || "{}");
  } catch {
    return { ok: false, message: "BOTKEEP_ROUTES_JSON is not valid JSON." };
  }

  const route = routes[action];
  if (!route || typeof route.path !== "string" || !route.path.startsWith("/")) {
    return { ok: false, message: `The "${action}" endpoint has not been configured. No endpoint is assumed.` };
  }

  const method = String(route.method || (["status", "logs", "storage", "resources"].includes(action) ? "GET" : "POST")).toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    return { ok: false, message: "Configured HTTP method is not allowed." };
  }

  let base;
  try {
    base = new URL(env.BOTKEEP_API_BASE_URL);
  } catch {
    return { ok: false, message: "BOTKEEP_API_BASE_URL is not a valid URL." };
  }
  if (base.protocol !== "https:") {
    return { ok: false, message: "Botkeep API base URL must use HTTPS." };
  }

  const endpoint = new URL(route.path, base);
  if (endpoint.origin !== base.origin) {
    return { ok: false, message: "Configured endpoint must remain on the Botkeep API host." };
  }

  const headerName = env.BOTKEEP_AUTH_HEADER_NAME || DEFAULT_AUTH_HEADER;
  const authPrefix = env.BOTKEEP_AUTH_PREFIX ?? "Bearer ";
  const headers = {
    Accept: "application/json",
    [headerName]: `${authPrefix}${env.BOTKEEP_API_KEY}`,
  };
  const init = { method, headers, signal: AbortSignal.timeout(12000) };

  if (route.body !== undefined && method !== "GET") {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(route.body);
  }

  try {
    const response = await fetch(endpoint, init);
    if (!response.ok) {
      return { ok: false, message: `Botkeep returned HTTP ${response.status}.` };
    }
    const raw = await response.text();
    let data;
    try { data = JSON.parse(raw); } catch { data = raw; }
    return { ok: true, data };
  } catch (error) {
    return { ok: false, message: safeError(error) };
  }
}

async function sendMessage(env, chatId, text, replyMarkup) {
  return telegram(env, "sendMessage", {
    chat_id: chatId,
    text: String(text).slice(0, MAX_TELEGRAM_TEXT),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    disable_web_page_preview: true,
  });
}

async function editMessage(env, chatId, messageId, text, replyMarkup) {
  return telegram(env, "editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text: String(text).slice(0, MAX_TELEGRAM_TEXT),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

async function answerCallback(env, callbackQueryId, text) {
  return telegram(env, "answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    ...(text ? { text } : {}),
  });
}

async function telegram(env, method, payload) {
  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) throw new Error(`Telegram API returned HTTP ${response.status}`);
  return response.json();
}

function redactSensitiveText(value) {
  return String(value)
    .replace(/(authorization|api[_-]?key|token|password|secret)(["'\\s:=]+)[^"'\\s,}]+/gi, "$1$2[REDACTED]")
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_TELEGRAM_TOKEN]");
}

function safeError(error) {
  return error instanceof Error ? error.message.slice(0, 200) : "Unknown error";
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
