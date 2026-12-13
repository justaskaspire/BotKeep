import { formatPlainLanguage } from "./botkeep/formatter.js";

const MAX_TELEGRAM_TEXT = 3800;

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
    case "/github":
    case "/update":
      await runGitHubUpdateCheck(env, chat);
      break;
    case "/pull":
      await askConfirmation(env, chat, "pull");
      break;
    case "/deploy":
      await sendMessage(env, chat, await deploymentGuidance(env));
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
    if (action === "github") {
      await answerCallback(env, query.id, "Checking GitHub…");
      await runGitHubUpdateCheck(env, chat);
      return;
    }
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
    if (!["restart", "stop", "start", "pull"].includes(action)) {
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
    if (!["restart", "stop", "start", "pull"].includes(action)) {
      await answerCallback(env, query.id, "Unknown action.");
      return;
    }
    await answerCallback(env, query.id, "Sending request…");
    const botkeepAction = action === "pull" ? "restart" : action;
    const result = await callBotkeep(env, botkeepAction);
    const label = action === "start" ? "Start" : action[0].toUpperCase() + action.slice(1);
    const output = result.ok
      ? action === "pull"
        ? "Botkeep accepted the restart request. The latest GitHub commit will be pulled only if Pull on start is enabled for this workload in Botkeep's GitHub settings. Check /logs and /status after it restarts."
        : `Botkeep accepted the ${label.toLowerCase()} request. Check /status to verify the actual runtime state.`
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
    "✦ BOTKEEP  /  MANAGER",
    "━━━━━━━━━━━━━━━━━━",
    "App  ·  just.a.bot",
    "",
    "MONITOR",
    "/status     Application status",
    "/logs        Recent console output",
    "/storage   Disk information",
    "/resources CPU & memory",
    "/github     Latest GitHub commit",
    "/update    Check for updates",
    "/pull       Pull latest GitHub commit (requires pull-on-start)",
    "/deploy    Deployment instructions",
    "",
    "CONTROL",
    "/restart   Restart application",
    "/stop        Stop application",
    "/startbot Start application",
    "",
    "Private access only  ·  Owner protected",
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
      [{ text: "🐙 GitHub update", callback_data: "read:github" }],
      [{ text: "⬇️ Pull latest commit", callback_data: "ask:pull" }],
      [
        { text: "🔄 Restart", callback_data: "ask:restart" },
        { text: "⏹ Stop", callback_data: "ask:stop" },
      ],
      [{ text: "▶️ Start", callback_data: "ask:start" }],
    ],
  };
}

async function runGitHubUpdateCheck(env, chatId) {
  const repository = env.GITHUB_REPOSITORY || "justaskaspire/just.a.bot";
  const branch = env.GITHUB_BRANCH || "main";
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) || !/^[A-Za-z0-9_.\/-]+$/.test(branch)) {
    await sendMessage(env, chatId, "GitHub repository or branch configuration is invalid.");
    return;
  }

  try {
    const endpoint = new URL("https://api.github.com/repos/" + repository + "/commits");
    endpoint.searchParams.set("sha", branch);
    endpoint.searchParams.set("per_page", "1");

    // Cache the latest-commit response briefly to avoid repeated API calls.
    const cache = caches.default;
    const cacheKey = new Request(endpoint.toString(), { method: "GET" });
    let cached = await cache.match(cacheKey);
    let commits;

    if (cached) {
      commits = await cached.json();
    } else {
      const headers = {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "BotKeep-Manager",
      };
      if (env.GITHUB_TOKEN) headers.Authorization = "Bearer " + env.GITHUB_TOKEN;

      const response = await fetch(endpoint, {
        headers,
        signal: AbortSignal.timeout(10000),
      });

      if (response.status === 403 || response.status === 429) {
        const remaining = response.headers.get("x-ratelimit-remaining");
        const reset = response.headers.get("x-ratelimit-reset");
        const retryAfter = response.headers.get("retry-after");
        const body = await response.json().catch(() => ({}));
        const isRateLimited = response.status === 429 || remaining === "0" ||
          /rate limit|secondary rate/i.test(String(body.message || ""));

        if (isRateLimited) {
          let wait = "";
          if (retryAfter && /^\\d+$/.test(retryAfter)) {
            wait = " Retry after about " + retryAfter + " seconds.";
          } else if (remaining === "0" && reset && /^\\d+$/.test(reset)) {
            const seconds = Math.max(0, Number(reset) - Math.floor(Date.now() / 1000));
            wait = " Try again in about " + seconds + " seconds (UTC reset time available from GitHub).";
          } else {
            wait = " Wait at least 60 seconds before retrying.";
          }
          await sendMessage(env, chatId, "GitHub API rate limit reached." + wait);
        } else {
          await sendMessage(env, chatId, "GitHub denied the request (HTTP " + response.status + "): " +
            cleanDisplayText(body.message || "Check GITHUB_TOKEN permissions.", 250));
        }
        return;
      }

      if (!response.ok) {
        await sendMessage(env, chatId, "GitHub check failed (HTTP " + response.status + ").");
        return;
      }

      commits = await response.json();
      const cacheResponse = new Response(JSON.stringify(commits), {
        headers: { "Cache-Control": "public, max-age=60", "Content-Type": "application/json" },
      });
      await cache.put(cacheKey, cacheResponse);
    }
    const commit = Array.isArray(commits) ? commits[0] : null;
    if (!commit?.sha || !commit.commit) {
      await sendMessage(env, chatId, "No commit was returned for " + repository + " (" + branch + ").");
      return;
    }
    const message = cleanDisplayText(commit.commit.message || "No commit message", 500);
    const author = cleanDisplayText(commit.commit.author?.name || commit.author?.login || "Unknown", 100);
    const date = cleanDisplayText(commit.commit.author?.date || "Unknown", 80);
    const shortSha = commit.sha.slice(0, 12);
    const link = commit.html_url || "https://github.com/" + repository + "/commits/" + encodeURIComponent(branch);
    await sendMessage(env, chatId, [
      "✦ GitHub update check",
      "",
      "Repository: " + repository,
      "Branch: " + branch,
      "Latest commit: " + shortSha,
      "Author: " + author,
      "Date: " + date,
      "",
      "Message: " + message,
      "",
      "Commit: " + link,
      "",
      "Deployment state: not verified by this check. Use /deploy for the supported Botkeep deployment path.",
    ].join("\n"));
  } catch (error) {
    await sendMessage(env, chatId, "GitHub check unavailable: " + safeError(error));
  }
}

async function deploymentGuidance(env) {
  const repository = env.GITHUB_REPOSITORY || "justaskaspire/just.a.bot";
  const branch = env.GITHUB_BRANCH || "main";
  return [
    "✦ Deploy just.a.bot",
    "",
    "Botkeep's published GitHub workflow currently requires applying a repository revision from its GitHub tab. Its public documentation does not describe a supported Developer API endpoint for selecting a GitHub revision and deploying it.",
    "",
    "1. Open Botkeep and select just.a.bot.",
    "2. Open the GitHub tab.",
    "3. Select " + repository + " and branch " + branch + ".",
    "4. Preview the revision and review changed files.",
    "5. Apply the update and choose whether to restart.",
    "6. Check /status and /logs here after deployment.",
    "",
    "No deployment has been triggered by this command."
  ].join("\n");
}

async function askConfirmation(env, chatId, action) {
  const label = action === "start" ? "start" : action;
  const prompt = action === "pull"
    ? "Pull latest GitHub commit and restart just.a.bot? This requires Pull on start to be enabled in Botkeep's GitHub settings."
    : `Confirm: ${label} just.a.bot?`;
  await sendMessage(env, chatId, prompt, {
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

  let output = formatPlainLanguage(data, action);
  if (redact) output = redactSensitiveText(output);
  if (!output) output = "No details were provided by Botkeep.";
  await sendMessage(env, chatId, "✦ " + title + "\n\n" + output.slice(0, MAX_TELEGRAM_TEXT));
}

function formatBotkeepData(data, action) {
  if (data == null || data === "") return "No details were provided by Botkeep.";
  if (typeof data === "string") return cleanDisplayText(data, 3500);
  if (action === "logs") {
    const lines = findLogLines(data);
    return lines.length ? lines.slice(-30).map(line => "│ " + cleanDisplayText(line, 240)).join("\n") : "No recent log entries were returned.";
  }
  const fields = [];
  const hidden = /^(id|uuid|environment|env|secrets|token|api.?key|password|authorization|metadata|links|url)$/i;
  const important = /^(status|state|name|workload|cpu|cpu.?usage|memory|ram|disk|storage|used|total|available|limit|usage|uptime|region|message|error|note)$/i;
  const aliases = { status:"Status", state:"State", name:"Application", workload:"Application", cpu:"CPU", memory:"Memory", ram:"Memory", disk:"Disk", storage:"Storage", uptime:"Uptime", region:"Region", message:"Details", error:"Error", note:"Note" };
  function label(key) { const k=String(key).replace(/([a-z0-9])([A-Z])/g,"$1 $2").replace(/[_-]+/g," ").trim(); return aliases[k.replace(/\s/g,"").toLowerCase()] || k.replace(/\b\w/g,ch=>ch.toUpperCase()); }
  function scalar(v) {
    if (v == null || v === "") return "—";
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (typeof v === "number") return Number.isFinite(v) ? String(v) : "—";
    if (typeof v === "string") return cleanDisplayText(v,180);
    if (Array.isArray(v)) return !v.length ? "None" : v.every(x=>["string","number","boolean"].includes(typeof x)) ? v.slice(0,6).join(", ") : v.length+" entries";
    return null;
  }
  function walk(obj,depth=0) {
    if (!obj || typeof obj!=="object" || depth>3 || fields.length>=14) return;
    if (Array.isArray(obj)) { for (const item of obj.slice(0,6)) walk(item,depth+1); return; }
    const entries=Object.entries(obj).filter(([key])=>!hidden.test(key));
    entries.sort((a,b)=>Number(important.test(b[0]))-Number(important.test(a[0])));
    for (const [key,value] of entries) { if(fields.length>=14) break; const text=scalar(value); if(text!==null) fields.push({key:label(key),value:text}); else walk(value,depth+1); }
  }
  walk(data);
  const unique=[...new Map(fields.map(x=>[x.key+":"+x.value,x])).values()];
  if (!unique.length) return "Botkeep responded, but no readable details were available.";
  const status=unique.find(x=>/^(status|state)$/i.test(x.key));
  const heading=status ? ((/^(running|online|active|ready|healthy)$/i.test(status.value)?"🟢":/^(stopped|offline|inactive|failed|error)$/i.test(status.value)?"🔴":"🟡")+" "+status.key+": "+status.value) : "";
  return [heading,...unique.filter(x=>x!==status).map(x=>"• "+x.key+": "+x.value)].filter(Boolean).join("\n");
}

function cleanDisplayText(value,maxLength=180) {
  const text=String(value).replace(/[\u0000-\u001F\u007F]/g," ").replace(/\s+/g," ").trim();
  return text.length>maxLength ? text.slice(0,maxLength-1)+"…" : text;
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
