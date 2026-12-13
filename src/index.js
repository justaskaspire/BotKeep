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

  const command = text.split(/\s+/, 1)[0].split("@")[0].toLowerCase();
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
    await sendMessage(env, chatId, title + " unavailable: " + result.message);
    return;
  }

  let data = result.data;
  if (action === "storage" || action === "resources") {
    const terms = action === "storage" ? /storage|disk|volume/i : /memory|ram|cpu|resource/i;
    const matches = collectMatchingFields(data, terms);
    if (matches.length) {
      data = Object.fromEntries(matches);
    } else {
      data = {
        note: action === "storage"
          ? "No storage fields were returned in workload details. The Developer API does not document a separate storage-usage endpoint."
          : "No CPU/RAM usage fields were returned. The Developer API documents resource-limit updates, not a separate live usage endpoint.",
        workloadDetails: data,
      };
    }
  }

  let output = formatBotkeepData(data, action);
  if (redact) output = redactSensitiveText(output);
  if (!output) output = "No details were provided by Botkeep.";
  await sendMessage(env, chatId, "✦ " + title + "\n\n" + output.slice(0, MAX_TELEGRAM_TEXT));
}

function formatBotkeepData(data, action) {
  if (data == null || data === "") return "No details were provided by Botkeep.";
  if (typeof data === "string") return data.trim();
  if (action === "logs") {
    const lines = findLogLines(data);
    if (lines.length) return lines.slice(-35).map(line => "• " + line).join("\n");
  }
  const rows = [];
  const hidden = /^(environment|env|secrets|token|api.?key|password|authorization)$/i;
  const preferred = /^(status|state|name|workload|runtime|uptime|cpu|memory|ram|disk|storage|used|total|available|limit|usage|created.?at|updated.?at|region|message|error)$/i;
  function label(key) {
    return String(key).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
  }
  function render(value, key) {
    if (value == null || value === "") return "—";
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (["string", "number"].includes(typeof value)) return String(value).length > 220 ? String(value).slice(0, 217) + "…" : String(value);
    if (Array.isArray(value)) return value.length ? (value.every(v => ["string", "number", "boolean"].includes(typeof v)) ? value.slice(0, 8).join(", ") : value.length + " items") : "None";
    return "";
  }
  function walk(value, depth = 0) {
    if (!value || typeof value !== "object" || depth > 3 || rows.length >= 22) return;
    if (Array.isArray(value)) { for (const item of value.slice(0, 8)) walk(item, depth + 1); return; }
    const entries = Object.entries(value).filter(([key]) => !hidden.test(key));
    entries.sort((a,b) => Number(preferred.test(b[0])) - Number(preferred.test(a[0])));
    for (const [key, child] of entries) {
      if (rows.length >= 22) break;
      const text = render(child, key);
      if (text) rows.push("• " + label(key) + ": " + text);
      else walk(child, depth + 1);
    }
  }
  walk(data);
  return rows.length ? rows.join("\n") : "Botkeep responded, but no readable details were available.";
}

function findLogLines(data) {
  if (typeof data === "string") return data.split(/\r?\n/).filter(Boolean);
  if (Array.isArray(data)) return data.map(item => typeof item === "string" ? item : item && typeof item === "object" ? [item.timestamp || item.time, item.level, item.message || item.text || item.log].filter(Boolean).join(" · ") : String(item)).filter(Boolean);
  if (data && typeof data === "object") {
    for (const key of ["logs", "lines", "items", "entries", "data", "results"]) if (data[key] != null) { const lines = findLogLines(data[key]); if (lines.length) return lines; }
    if (data.message || data.text || data.log) return [String(data.message || data.text || data.log)];
  }
  return [];
}
function collectMatchingFields(value, pattern, prefix = "", found = [], depth = 0) {
  if (!value || typeof value !== "object" || depth > 5) return found;
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? prefix + "." + key : key;
    if (pattern.test(key)) found.push([path, child]);
    if (child && typeof child === "object") collectMatchingFields(child, pattern, path, found, depth + 1);
  }
  return found.slice(0, 30);
}

async function callBotkeep(env, action) {
  if (!env.BOTKEEP_API_BASE_URL || !env.BOTKEEP_API_KEY) {
    return { ok: false, message: "Botkeep API base URL or API key is not configured." };
  }

  const allowedActions = ["status", "logs", "storage", "resources", "restart", "stop", "start"];
  if (!allowedActions.includes(action)) return { ok: false, message: "Unsupported Botkeep action." };

  const list = await botkeepRequest(env, "/api/v1/developer/workloads?limit=100");
  if (!list.ok) return list;

  const workloads = findNamedWorkloads(list.data, "just.a.bot");
  if (workloads.length === 0) {
    return { ok: false, message: 'No workload named "just.a.bot" was found in the API key scope.' };
  }
  if (workloads.length > 1) {
    return { ok: false, message: 'Multiple workloads named "just.a.bot" were found. Refusing to choose one automatically.' };
  }

  const workloadId = workloads[0].id;
  if (action === "logs") {
    return botkeepRequest(env, "/api/v1/developer/workloads/" + encodeURIComponent(workloadId) + "/logs?lines=100");
  }
  if (["restart", "stop", "start"].includes(action)) {
    return botkeepRequest(env, "/api/v1/developer/workloads/" + encodeURIComponent(workloadId) + "/actions", {
      method: "POST",
      body: { action: action },
      idempotency: true,
    });
  }

  return botkeepRequest(env, "/api/v1/developer/workloads/" + encodeURIComponent(workloadId));
}

function findNamedWorkloads(payload, wantedName) {
  const roots = [payload?.items, payload?.workloads, payload?.data, payload?.results, payload];
  const candidates = [];
  const seen = new Set();
  const visit = (value, depth = 0) => {
    if (!value || typeof value !== "object" || depth > 6 || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    const name = value.name ?? value.workloadName ?? value.workload_name;
    const id = value.id ?? value.workloadId ?? value.workload_id;
    if (typeof name === "string" && name.trim() === wantedName && (typeof id === "string" || typeof id === "number")) {
      candidates.push({ id: String(id), name: name });
    }
    for (const [key, child] of Object.entries(value)) {
      if (["environment", "env", "secrets", "token", "apiKey"].includes(key)) continue;
      visit(child, depth + 1);
    }
  };
  for (const root of roots) visit(root);
  return [...new Map(candidates.map(item => [item.id, item])).values()];
}

async function botkeepRequest(env, path, options = {}) {
  let base;
  try {
    base = new URL(env.BOTKEEP_API_BASE_URL);
  } catch {
    return { ok: false, message: "BOTKEEP_API_BASE_URL is not a valid URL." };
  }
  if (base.protocol !== "https:" || base.origin !== "https://api.botkeep.cloud") {
    return { ok: false, message: "Botkeep API host must be https://api.botkeep.cloud." };
  }

  const endpoint = new URL(path, base);
  if (endpoint.origin !== base.origin || !endpoint.pathname.startsWith("/api/v1/developer/")) {
    return { ok: false, message: "Blocked an untrusted Botkeep API path." };
  }

  const headers = {
    Accept: "application/json",
    Authorization: "Bearer " + env.BOTKEEP_API_KEY,
  };
  const init = { method: options.method || "GET", headers: headers, signal: AbortSignal.timeout(12000) };
  if (options.idempotency) headers["Idempotency-Key"] = crypto.randomUUID();
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }

  try {
    const response = await fetch(endpoint, init);
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
    if (!response.ok) {
      const detail = typeof data?.detail === "string" ? data.detail : "";
      return { ok: false, message: "Botkeep returned HTTP " + response.status + "." + (detail ? " " + detail.slice(0, 180) : "") };
    }
    return { ok: true, data: data };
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
    .replace(/(authorization|api[_-]?key|token|password|secret)(["'\s:=]+)[^"'\s,}]+/gi, "$1$2[REDACTED]")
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
