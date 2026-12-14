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
      return json({ ok: false, error: "The manager's Telegram connection is not fully set up." }, 500);
    }

    const suppliedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (!constantTimeEqual(suppliedSecret || "", env.TELEGRAM_WEBHOOK_SECRET)) {
      return new Response("Unauthorized", { status: 401 });
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return json({ ok: false, error: "Telegram sent a message the manager couldn't read." }, 400);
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
    case "/status":
      await runReadAction(env, chat, "dashboard", "just.a.bot");
      break;
    case "/logs":
      await runReadAction(env, chat, "logs", "Recent logs");
      break;
    case "/sftp":
      await runSftpDiagnostic(env, chat);
      break;
    case "/temp":
    case "/storage":
      await runTempInspection(env, chat);
      break;
    case "/clear-temp":
      await askTempCleanup(env, chat);
      break;
    case "/pull":
      await askConfirmation(env, chat, "pull");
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
      await sendMessage(env, chat, "I don't recognize that command. Send /start to see what I can do.");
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

  if (data === "sftp:test") {
    await answerCallback(env, query.id, "Checking SFTP connection…");
    await runSftpDiagnostic(env, chat);
    return;
  }

  if (data === "temp:inspect") {
    await answerCallback(env, query.id, "Inspecting temporary storage…");
    await runTempInspection(env, chat);
    return;
  }

  if (data === "temp:clear:ask") {
    await answerCallback(env, query.id, "Checking safe cleanup conditions…");
    await askTempCleanup(env, chat);
    return;
  }

  if (data === "temp:clear:confirm") {
    await answerCallback(env, query.id, "Rechecking and cleaning eligible files…");
    await executeTempCleanup(env, chat, message.message_id);
    return;
  }

  if (data === "read:logs") {
    await answerCallback(env, query.id, "Loading logs…");
    await runReadAction(env, chat, "logs", "Recent logs");
    return;
  }

  if (data === "refresh") {
    await answerCallback(env, query.id, "Refreshing…");
    await runReadAction(env, chat, "dashboard", "just.a.bot");
    return;
  }

  if (data.startsWith("ask:")) {
    const action = data.slice(4);
    if (!["restart", "stop", "start", "pull"].includes(action)) {
      await answerCallback(env, query.id, "I don't recognize that option. Please open the dashboard again.");
      return;
    }
    await answerCallback(env, query.id);
    await askConfirmation(env, chat, action);
    return;
  }

  if (data === "cancel:temp") {\n    await answerCallback(env, query.id, "Cleanup cancelled.");\n    await editMessage(env, chat, message.message_id, "Cleanup cancelled. No files were changed.", dashboardKeyboard());\n    return;\n  }\n\n  if (data.startsWith("cancel:")) {
    await answerCallback(env, query.id, "Cancelled.");
    await editMessage(env, chat, message.message_id, "Action cancelled.", dashboardKeyboard());
    return;
  }

  if (data.startsWith("confirm:")) {
    const action = data.slice(8);
    if (!["restart", "stop", "start", "pull"].includes(action)) {
      await answerCallback(env, query.id, "I don't recognize that option. Please open the dashboard again.");
      return;
    }
    await answerCallback(env, query.id, "Working on it…");
    const botkeepAction = action === "pull" ? "restart" : action;
    const result = await callBotkeep(env, botkeepAction);
    await recordActivity(env, action, result);
    const label = action === "start" ? "Start" : action[0].toUpperCase() + action.slice(1);
    const output = result.ok
      ? action === "pull"
        ? "Botkeep accepted the restart request. It will pull the newest GitHub code only if “Pull on start” is enabled in your Botkeep settings. After the restart, use /status to check the app."
        : `Botkeep accepted your request to ${label.toLowerCase()} the app. Use /status in a moment to check what happened.`
      : `I couldn't ${label.toLowerCase()} the app: ${result.message}`;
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

function dashboardKeyboard() {
  return {
    inline_keyboard: [
      [{ text: "🔄 Refresh", callback_data: "refresh" }, { text: "📜 Logs", callback_data: "read:logs" }],
      [{ text: "⬇️ Pull latest commit", callback_data: "ask:pull" }],
      [{ text: "🔐 Test SFTP connection", callback_data: "sftp:test" }],
      [{ text: "📦 Inspect temp storage", callback_data: "temp:inspect" }],
      [{ text: "🧹 Clear abandoned media files", callback_data: "temp:clear:ask" }],
      [
        { text: "▶️ Start", callback_data: "ask:start" },
        { text: "⏹ Stop", callback_data: "ask:stop" },
      ],
      [{ text: "🔁 Restart", callback_data: "ask:restart" }],
    ],
  };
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

async function runReadAction(env, chatId, action, title) {
  const result = await callBotkeep(env, action);
  if (!result.ok) {
    await sendMessage(env, chatId, "I couldn't load the dashboard: " + result.message, dashboardKeyboard());
    return;
  }
  const output = action === "logs"
    ? await renderCombinedLogs(env, result.data)
    : formatPlainLanguage(result.data, "dashboard");
  await sendMessage(env, chatId, (action === "logs" ? "✦ Recent logs" : "✦ just.a.bot") + "\n\n" + output.slice(0, MAX_TELEGRAM_TEXT), dashboardKeyboard());
}


async function runSftpDiagnostic(env, chatId) {
  const required = ["SFTP_USERNAME", "SFTP_PASSWORD"];
  const missing = required.filter((key) => !env[key]);
  if (missing.length) {
    await sendMessage(
      env,
      chatId,
      "SFTP isn't configured yet. Add these as Cloudflare Worker secrets: " +
        missing.join(", ") +
        ". The server and port are already set to node18.botkeep.cloud:2039.",
      dashboardKeyboard(),
    );
    return;
  }

  let sftp;
  try {
    const { connect } = await import("edgeport/sftp");
    sftp = await connect({
      hostname: env.SFTP_HOST || "node18.botkeep.cloud",
      port: Number(env.SFTP_PORT || 2039),
      username: env.SFTP_USERNAME,
      password: env.SFTP_PASSWORD,
      timeoutMs: 10000,
    });

    const root = await sftp.realpath(".");
    const entries = await sftp.list(root);
    const visible = entries
      .filter((entry) => entry.filename !== "." && entry.filename !== "..")
      .slice(0, 25)
      .map((entry) => {
        const kind = entry.attrs.isDirectory ? "📁" : "📄";
        return kind + " " + cleanDisplayText(entry.filename, 90);
      });

    const output = [
      "✅ SFTP connection successful.",
      "",
      "Starting directory: " + cleanDisplayText(root, 180),
      "Visible entries: " + entries.filter((entry) => entry.filename !== "." && entry.filename !== "..").length,
      "",
      visible.length ? visible.join("\n") : "The starting directory is empty.",
      "",
      "No files were changed or deleted.",
    ].join("\n");
    await sendMessage(env, chatId, output, dashboardKeyboard());
  } catch (error) {
    console.error("SFTP diagnostic failed:", safeError(error));
    await sendMessage(
      env,
      chatId,
      "❌ SFTP connection failed. Check the server, port, username, password and whether BotKeep allows connections from Cloudflare. No files were changed.",
      dashboardKeyboard(),
    );
  } finally {
    if (sftp) {
      try { await sftp.close(); } catch (error) {
        console.error("Could not close SFTP session:", safeError(error));
      }
    }
  }
}


async function runTempInspection(env, chatId) {
  if (!env.SFTP_USERNAME || !env.SFTP_PASSWORD) {
    await sendMessage(env, chatId, "SFTP isn't configured. Add SFTP_USERNAME and SFTP_PASSWORD as Cloudflare Worker secrets.", dashboardKeyboard());
    return;
  }

  let sftp;
  try {
    const { connect } = await import("edgeport/sftp");
    sftp = await connect({
      hostname: env.SFTP_HOST || "node18.botkeep.cloud",
      port: Number(env.SFTP_PORT || 2039),
      username: env.SFTP_USERNAME,
      password: env.SFTP_PASSWORD,
      timeoutMs: 10000,
    });

    // The account's starting directory was verified as /. Resolve /temp and
    // require the canonical path to remain exactly /temp before inspecting it.
    const tempRoot = await sftp.realpath("/temp");
    if (tempRoot !== "/temp") {
      throw new Error("The temporary folder did not resolve to the expected /temp path.");
    }
    const rootAttrs = await sftp.stat(tempRoot);
    if (!rootAttrs.isDirectory) {
      throw new Error("/temp exists but is not a directory.");
    }

    const report = {
      files: 0,
      directories: 0,
      bytes: 0,
      symlinks: 0,
      unclassified: 0,
      errors: 0,
      visited: 0,
      truncated: false,
      largest: [],
    };
    const MAX_ENTRIES = 600;
    const MAX_DEPTH = 6;

    async function walk(directory, relative, depth) {
      if (depth > MAX_DEPTH || report.visited >= MAX_ENTRIES) {
        report.truncated = true;
        return;
      }
      let entries;
      try {
        entries = await sftp.list(directory);
      } catch {
        report.errors += 1;
        return;
      }

      for (const entry of entries) {
        if (entry.filename === "." || entry.filename === "..") continue;
        if (report.visited >= MAX_ENTRIES) {
          report.truncated = true;
          return;
        }
        // SFTP names are single path components. Reject anything suspicious
        // rather than allowing it to alter the path being inspected.
        const name = String(entry.filename || "");
        if (!name || name.includes("/") || name.includes("\\") || name.includes("\0")) {
          report.unclassified += 1;
          continue;
        }
        report.visited += 1;
        const path = directory === "/" ? "/" + name : directory + "/" + name;
        const relPath = relative ? relative + "/" + name : name;
        const attrs = entry.attrs || {};
        const mode = Number(attrs.permissions);
        if (!Number.isFinite(mode)) {
          report.unclassified += 1;
          continue;
        }
        const kind = mode & 0o170000;
        if (kind === 0o120000) {
          // Never follow symlinks during inspection.
          report.symlinks += 1;
          continue;
        }
        if (kind === 0o040000 && attrs.isDirectory) {
          report.directories += 1;
          if (depth >= MAX_DEPTH) {
            report.truncated = true;
            continue;
          }
          await walk(path, relPath, depth + 1);
          continue;
        }
        if (kind === 0o100000) {
          const size = Number(attrs.size);
          if (!Number.isFinite(size) || size < 0) {
            report.unclassified += 1;
            continue;
          }
          report.files += 1;
          report.bytes += size;
          report.largest.push({ path: relPath, size });
          report.largest.sort((a, b) => b.size - a.size);
          if (report.largest.length > 8) report.largest.length = 8;
          continue;
        }
        // Unknown file types (or incomplete SFTP attributes) are not opened.
        report.unclassified += 1;
      }
    }

    await walk(tempRoot, "", 0);
    const largestLines = report.largest.length
      ? report.largest.map((item) => "• " + cleanDisplayText(item.path, 120) + " — " + formatStorageBytes(item.size)).join("\n")
      : "No regular files found.";
    const notes = [];
    if (report.symlinks) notes.push("Skipped symbolic links: " + report.symlinks);
    if (report.unclassified) notes.push("Skipped entries with unknown file type/attributes: " + report.unclassified);
    if (report.errors) notes.push("Folders that could not be read: " + report.errors);
    if (report.truncated) notes.push("Inspection limit reached; this is a partial total.");
    const output = [
      "📦 TEMPORARY STORAGE INSPECTION",
      "",
      "Folder: /temp",
      "Regular files: " + report.files,
      "Subfolders: " + report.directories,
      "Total size: " + formatStorageBytes(report.bytes),
      "",
      "Largest files:",
      largestLines,
      "",
      notes.length ? notes.join("\n") : "Inspection completed without skipped entries.",
      "",
      "🔒 Read-only inspection. No files were changed or deleted.",
    ].join("\n");
    await sendMessage(env, chatId, output, dashboardKeyboard());
  } catch (error) {
    console.error("Temporary storage inspection failed:", safeError(error));
    await sendMessage(
      env,
      chatId,
      "❌ I couldn't safely inspect /temp. No files were changed. Check the SFTP connection and folder permissions.",
      dashboardKeyboard(),
    );
  } finally {
    if (sftp) {
      try { await sftp.close(); } catch (error) {
        console.error("Could not close SFTP session:", safeError(error));
      }
    }
  }
}


const TEMP_MEDIA_EXTENSIONS = new Set([
  ".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v", ".mpg", ".mpeg",
  ".ts", ".3gp", ".mp3", ".m4a", ".aac", ".wav", ".ogg", ".flac",
]);

function extractWorkloadStatus(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 7) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractWorkloadStatus(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const [key, child] of Object.entries(value)) {
    if (["status", "state"].includes(String(key).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ").toLowerCase().replace(/\s/g, "")) &&
        typeof child === "string") return child.toLowerCase().trim();
  }
  for (const child of Object.values(value)) {
    const found = extractWorkloadStatus(child, depth + 1);
    if (found) return found;
  }
  return null;
}

async function getStoppedWorkloadStatus(env) {
  const result = await callBotkeep(env, "dashboard");
  if (!result.ok) return { safe: false, status: null, reason: "BotKeep's current workload status could not be verified." };
  const status = extractWorkloadStatus(result.data);
  const stoppedStates = new Set(["stopped", "offline", "inactive", "failed", "crashed"]);
  return {
    safe: stoppedStates.has(status),
    status,
    reason: status
      ? "BotKeep currently reports the workload as " + status + "."
      : "BotKeep did not provide a clear workload status.",
  };
}

async function scanEligibleTempMedia(sftp) {
  const root = await sftp.realpath("/temp");
  if (root !== "/temp") throw new Error("The temporary folder did not resolve to the exact /temp path.");
  const rootAttrs = await sftp.stat(root);
  if (!rootAttrs.isDirectory) throw new Error("/temp is not a directory.");

  const report = { files: [], bytes: 0, directories: 0, skipped: 0, visited: 0 };
  const MAX_ENTRIES = 600;
  const MAX_DEPTH = 6;

  async function walk(directory, relative, depth) {
    if (depth > MAX_DEPTH) throw new Error("The temporary folder is deeper than the safety limit.");
    const entries = await sftp.list(directory);
    for (const entry of entries) {
      if (entry.filename === "." || entry.filename === "..") continue;
      if (++report.visited > MAX_ENTRIES) throw new Error("The temporary folder exceeds the 600-entry safety limit.");
      const name = String(entry.filename || "");
      if (!name || name.includes("/") || name.includes("\\") || name.includes("\0")) {
        throw new Error("An unsafe filename was found. Cleanup was cancelled.");
      }
      const path = directory + "/" + name;
      const relativePath = relative ? relative + "/" + name : name;
      const attrs = entry.attrs || {};
      const permissions = Number(attrs.permissions);
      if (!Number.isFinite(permissions)) {
        report.skipped++;
        continue;
      }
      const kind = permissions & 0o170000;
      if (kind === 0o120000) {
        report.skipped++;
        continue;
      }
      if (kind === 0o040000 && attrs.isDirectory) {
        report.directories++;
        await walk(path, relativePath, depth + 1);
      } else if (kind === 0o100000) {
        const dot = name.lastIndexOf(".");
        const extension = dot >= 0 ? name.slice(dot).toLowerCase() : "";
        if (TEMP_MEDIA_EXTENSIONS.has(extension)) {
          const size = Number(attrs.size);
          if (!Number.isFinite(size) || size < 0) throw new Error("A media file has an unknown size. Cleanup was cancelled.");
          report.files.push({ path, relativePath, size });
          report.bytes += size;
        }
      } else {
        report.skipped++;
      }
    }
  }

  await walk(root, "", 0);
  return report;
}

async function withSftp(env, operation) {
  const { connect } = await import("edgeport/sftp");
  const sftp = await connect({
    hostname: env.SFTP_HOST || "node18.botkeep.cloud",
    port: Number(env.SFTP_PORT || 2039),
    username: env.SFTP_USERNAME,
    password: env.SFTP_PASSWORD,
    timeoutMs: 10000,
  });
  try { return await operation(sftp); }
  finally { try { await sftp.close(); } catch (error) { console.error("Could not close SFTP session:", safeError(error)); } }
}

async function askTempCleanup(env, chatId) {
  if (!env.SFTP_USERNAME || !env.SFTP_PASSWORD) {
    await sendMessage(env, chatId, "SFTP isn't configured. No files were changed.", dashboardKeyboard());
    return;
  }
  const state = await getStoppedWorkloadStatus(env);
  if (!state.safe) {
    await sendMessage(env, chatId, "🛑 Cleanup blocked. " + state.reason + " Stop the bot and try again. No files were changed.", dashboardKeyboard());
    return;
  }
  try {
    const report = await withSftp(env, (sftp) => scanEligibleTempMedia(sftp));
    const output = [
      "🧹 TEMP CLEANUP PREVIEW",
      "",
      "Bot status: " + state.status,
      "Eligible media files: " + report.files.length,
      "Potential space to free: " + formatStorageBytes(report.bytes),
      "",
      report.files.length
        ? report.files.slice(0, 12).map(file => "• " + cleanDisplayText(file.relativePath, 100) + " — " + formatStorageBytes(file.size)).join("\n")
        : "No supported temporary media files were found.",
      "",
      report.skipped ? "Unclassified entries / links to preserve: " + report.skipped : "No unclassified entries found.",
      "",
      "Only recognized media files inside /temp will be deleted. Source code, .env, sessions, other data and folders will be preserved.",
      "The bot status and file list will be checked again before deletion.",
    ].join("\n");
    await sendMessage(env, chatId, output, report.files.length ? {
      inline_keyboard: [[
        { text: "🗑 Confirm cleanup", callback_data: "temp:clear:confirm" },
        { text: "Cancel", callback_data: "cancel:temp" },
      ]],
    } : dashboardKeyboard());
  } catch (error) {
    console.error("Temp cleanup preview failed:", safeError(error));
    await sendMessage(env, chatId, "❌ Cleanup preview failed safely: " + cleanDisplayText(safeError(error), 180) + ". No files were changed.", dashboardKeyboard());
  }
}

async function executeTempCleanup(env, chatId, messageId) {
  const state = await getStoppedWorkloadStatus(env);
  if (!state.safe) {
    await editMessage(env, chatId, messageId, "🛑 Cleanup cancelled. " + state.reason + " No files were changed.", dashboardKeyboard());
    return;
  }
  try {
    const result = await withSftp(env, async (sftp) => {
      const report = await scanEligibleTempMedia(sftp);
      let deleted = 0;
      let freed = 0;
      const failures = [];
      for (const file of report.files) {
        try {
          await sftp.remove(file.path);
          deleted++;
          freed += file.size;
        } catch (error) {
          failures.push(file.relativePath + ": " + safeError(error));
        }
      }
      return { deleted, freed, failures, candidates: report.files.length };
    });
    const lines = [
      "🧹 TEMP CLEANUP RESULT",
      "",
      "Files deleted: " + result.deleted + " / " + result.candidates,
      "Space freed (sum of deleted file sizes): " + formatStorageBytes(result.freed),
      "Bot status before cleanup: " + state.status,
      "",
      result.failures.length
        ? "Some files could not be deleted:\n" + result.failures.slice(0, 5).map(item => "• " + cleanDisplayText(item, 180)).join("\n")
        : "All eligible files were deleted successfully.",
      "",
      "No source code, .env, session files, non-media files or folders were deleted.",
      "Use /status to check the bot, then start it when ready.",
    ].join("\n");
    await editMessage(env, chatId, messageId, lines, dashboardKeyboard());
  } catch (error) {
    console.error("Temp cleanup failed:", safeError(error));
    await editMessage(env, chatId, messageId, "❌ Cleanup stopped safely: " + cleanDisplayText(safeError(error), 180) + ". Check /temp again. No other files were targeted.", dashboardKeyboard());
  }
}

function formatStorageBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unknown";
  if (bytes < 1024) return bytes + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0];
  for (let i = 1; i < units.length && value >= 1024; i++) {
    value /= 1024;
    unit = units[i];
  }
  return value.toFixed(2) + " " + unit;
}

async function recordActivity(env, action, result) {
  // KV is optional so existing deployments keep working until the binding is added.
  if (!env.ACTIVITY_LOGS || typeof env.ACTIVITY_LOGS.put !== "function") return;
  const entry = {
    timestamp: new Date().toISOString(),
    action: action === "pull" ? "Pull latest commit and restart" : action[0].toUpperCase() + action.slice(1),
    result: result.ok ? "Accepted by Botkeep" : "Failed",
    details: result.ok ? "BotKeep accepted the request." : cleanDisplayText(result.message || "Request failed", 180),
  };
  const key = "activity:" + Date.now() + ":" + crypto.randomUUID();
  try { await env.ACTIVITY_LOGS.put(key, JSON.stringify(entry), { expirationTtl: 60 * 60 * 24 * 30 }); }
  catch (error) { console.error("Could not save activity log:", safeError(error)); }
}

async function renderCombinedLogs(env, runtimeData) {
  const runtimeLines = formatPlainLanguage(runtimeData, "logs");
  let activityLines = "Activity history storage isn't connected yet.";
  if (env.ACTIVITY_LOGS && typeof env.ACTIVITY_LOGS.list === "function") {
    try {
      const listed = await env.ACTIVITY_LOGS.list({ prefix: "activity:", limit: 50 });
      const entries = [];
      for (const key of (listed.keys || []).slice(-20).reverse()) {
        const raw = await env.ACTIVITY_LOGS.get(key.name);
        if (!raw) continue;
        try {
          const item = JSON.parse(raw);
          entries.push("│ " + cleanDisplayText(item.timestamp || "", 40) + " · " +
            cleanDisplayText(item.action || "Action", 60) + " · " +
            cleanDisplayText(item.result || "Unknown", 50) +
            (item.details ? " — " + cleanDisplayText(item.details, 130) : ""));
        } catch { /* Ignore malformed stored entries. */ }
      }
      activityLines = entries.length ? entries.join("\n") : "No BotKeep actions have been recorded yet.";
    } catch (error) {
      activityLines = "Activity history couldn't be loaded.";
      console.error("Could not read activity logs:", safeError(error));
    }
  }
  return "APPLICATION CONSOLE\n" + runtimeLines + "\n\nBOTKEEP ACTIVITY\n" + activityLines;
}

async function callBotkeep(env, action) {
  if (!env.BOTKEEP_API_BASE_URL || !env.BOTKEEP_API_KEY) {
    return { ok: false, message: "The manager isn't connected to Botkeep yet. Its connection settings are missing." };
  }

  const allowedActions = ["dashboard", "logs", "restart", "stop", "start"];
  if (!allowedActions.includes(action)) return { ok: false, message: "The manager doesn't support that action." };

  const list = await botkeepRequest(env, "/api/v1/developer/workloads?limit=100");
  if (!list.ok) return list;

  const workloads = findNamedWorkloads(list.data, "just.a.bot");
  if (workloads.length === 0) {
    return { ok: false, message: "I couldn't find just.a.bot in the Botkeep account connected to this manager." };
  }
  if (workloads.length > 1) {
    return { ok: false, message: 'Multiple workloads named "just.a.bot" were found. Refusing to choose one automatically.' };
  }

  const workloadId = workloads[0].id;
  if (action === "logs") {
    return botkeepRequest(env, "/api/v1/developer/workloads/" + encodeURIComponent(workloadId) + "/logs?lines=50");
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
    return { ok: false, message: "The manager's Botkeep connection address is not valid." };
  }
  if (base.protocol !== "https:" || base.origin !== "https://api.botkeep.cloud") {
    return { ok: false, message: "The manager's Botkeep connection address is incorrect. Please check its settings." };
  }

  const endpoint = new URL(path, base);
  if (endpoint.origin !== base.origin || !endpoint.pathname.startsWith("/api/v1/developer/")) {
    return { ok: false, message: "The manager stopped an unsafe connection request." };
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
      return { ok: false, message: "Botkeep couldn't complete that request." + (detail ? " " + cleanDisplayText(detail, 160) : "") };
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

function cleanDisplayText(value, limit = 220) {
  return redactSensitiveText(String(value))
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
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
