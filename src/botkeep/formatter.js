const hiddenKeys = new Set([
  "id", "uuid", "environment", "env", "secrets", "secret", "token",
  "apikey", "password", "authorization", "metadata", "links", "url", "headers",
]);

const labels = {
  status: "Status",
  state: "Status",
  name: "Application",
  workload: "Application",
  runtime: "Runtime",
  runtimeversion: "Runtime version",
  sourcetype: "Code source",
  repository: "Repository",
  archivename: "Archive",
  branch: "Branch",
  startcommand: "Startup command",
  createdat: "Created",
  uptimeseconds: "Uptime",
  uptime: "Uptime",
  region: "Region",
  message: "Details",
  error: "Problem",
  note: "Note",
  used: "Used",
  total: "Total",
  available: "Available",
  limit: "Limit",
  usage: "Usage",
  deploymentfailed: "Deployment history",
  botcrashed: "Crash history",
  usagewarning: "Resource warning",
  action: "Last action",
  phase: "Last action result",
  requestedat: "Last action requested",
};

function clean(value, limit = 220) {
  const text = Array.from(String(value))
    .filter(ch => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > limit ? text.slice(0, limit - 1) + "…" : text;
}

function keyName(key) {
  return String(key).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replaceAll("_", " ").replaceAll("-", " ").toLowerCase().replaceAll(" ", "");
}

function label(key) {
  return labels[keyName(key)] || String(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replaceAll("-", " ")
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

function findField(value, wanted, depth = 0) {
  if (!value || typeof value !== "object" || depth > 5) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findField(item, wanted, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  for (const [key, child] of Object.entries(value)) {
    if (keyName(key) === wanted) return child;
  }
  for (const child of Object.values(value)) {
    const found = findField(child, wanted, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds)));
  if (!Number.isFinite(total)) return "Not available";
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const parts = [];
  if (days) parts.push(days + (days === 1 ? " day" : " days"));
  if (hours) parts.push(hours + (hours === 1 ? " hour" : " hours"));
  if (minutes) parts.push(minutes + (minutes === 1 ? " minute" : " minutes"));
  if (!days && !hours && (!minutes || parts.length < 2)) parts.push(secs + (secs === 1 ? " second" : " seconds"));
  return parts.slice(0, 2).join(", ");
}

function formatDate(value) {
  if (value == null || value === "") return "Not available";
  let date;
  if (typeof value === "number" || /^\d{10,13}$/.test(String(value))) {
    const number = Number(value);
    date = new Date(number < 1e12 ? number * 1000 : number);
  } else {
    date = new Date(value);
  }
  if (Number.isNaN(date.getTime())) return clean(value, 100);
  return new Intl.DateTimeFormat("en", {
    year: "numeric", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short",
  }).format(date);
}

function readableValue(key, value) {
  if (value == null || value === "") return "Not available";
  const normalized = keyName(key);
  if (normalized === "uptimeseconds") return formatDuration(value);
  if (normalized === "createdat" || normalized === "requestedat") return formatDate(value);
  if (typeof value === "boolean") {
    if (normalized === "deploymentfailed") return value ? "A deployment failure was recorded" : "No deployment failure reported";
    if (normalized === "botcrashed") return value ? "A crash was recorded" : "No crash reported";
    if (normalized === "usagewarning") return value ? "A resource-usage warning was reported" : "No resource warning reported";
    return value ? "Yes" : "No";
  }
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    const text = clean(value, 260);
    const lower = text.toLowerCase();
    if (normalized === "status" || normalized === "state") {
      if (["running", "online", "active", "ready", "healthy"].includes(lower)) return "Running normally";
      if (["starting", "booting", "initializing", "initialising", "provisioning"].includes(lower)) return "Starting";
      if (["restarting", "rebooting"].includes(lower)) return "Restarting";
      if (["stopping", "shutting_down", "terminating"].includes(lower)) return "Stopping";
      if (["queued", "pending", "deploying"].includes(lower)) return "Waiting to start";
      if (["stopped", "offline", "inactive"].includes(lower)) return "Stopped";
      if (["failed", "error", "crashed"].includes(lower)) return "Not running — an error was reported";
    }
    if (normalized === "runtime") return text.charAt(0).toUpperCase() + text.slice(1);
    if (normalized === "sourcetype") {
      if (lower === "github") return "GitHub";
      return text;
    }
    if (normalized === "action") return text.replaceAll("-", " ");
    if (normalized === "phase") {
      if (lower === "complete" || lower === "completed") return "Finished";
      if (lower === "failed") return "Failed";
      return text.charAt(0).toUpperCase() + text.slice(1);
    }
    return text;
  }
  if (Array.isArray(value)) return value.length ? value.slice(0, 8).map(v => typeof v === "object" ? "item" : clean(v, 70)).join(", ") : "None";
  return null;
}

function collect(value, rows, depth = 0) {
  if (!value || typeof value !== "object" || depth > 4 || rows.length >= 18) return;
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 8)) {
      if (item && typeof item === "object") collect(item, rows, depth + 1);
      else rows.push("• " + clean(item));
    }
    return;
  }
  const entries = Object.entries(value).filter(([key]) => !hiddenKeys.has(keyName(key)));
  entries.sort((a, b) => Number(["status", "state", "name", "message", "error"].includes(keyName(b[0]))) - Number(["status", "state", "name", "message", "error"].includes(keyName(a[0]))));
  for (const [key, child] of entries) {
    if (rows.length >= 18) break;
    const readable = readableValue(key, child);
    if (readable !== null) {
      if (readable !== "Not available") rows.push("• " + label(key) + ": " + readable);
    } else collect(child, rows, depth + 1);
  }
}

function formatStatus(data, includeExtras = true) {
  const name = findField(data, "name") || findField(data, "workloadname") || "Your application";
  const status = findField(data, "status") ?? findField(data, "state");
  const normalizedStatus = String(status ?? "").toLowerCase();
  const running = ["running", "online", "active", "ready", "healthy"].includes(normalizedStatus);
  const transitional = ["starting", "booting", "initializing", "initialising", "provisioning", "restarting", "rebooting", "stopping", "shutting_down", "terminating", "queued", "pending", "deploying"].includes(normalizedStatus);
  const statusLine = running
    ? "🟢 " + clean(name, 100) + " is currently running."
    : transitional
      ? "🟡 " + clean(name, 100) + " — " + readableValue("status", status) + "."
      : status != null
        ? "🔴 " + clean(name, 100) + " status: " + readableValue("status", status) + "."
        : "ℹ️ Status information was returned for " + clean(name, 100) + ".";

  const lines = [statusLine];
  const runtime = findField(data, "runtime");
  const runtimeVersion = findField(data, "runtimeversion");
  if (runtime != null) lines.push("• Runtime: " + clean(String(runtime).toUpperCase() === "PYTHON" ? "Python" : runtime, 80) + (runtimeVersion != null ? " " + clean(runtimeVersion, 30) : ""));
  const source = findField(data, "sourcetype");
  const repository = findField(data, "repository");
  const branch = findField(data, "branch");
  if (source != null || repository != null) {
    lines.push("• Code source: " + [source ? readableValue("sourcetype", source) : null, repository ? clean(repository, 120) : null, branch ? "branch " + clean(branch, 60) : null].filter(Boolean).join(" · "));
  }
  const startCommand = findField(data, "startcommand");
  if (startCommand != null) lines.push("• Startup command: " + clean(startCommand, 120));
  const uptime = findField(data, "uptimeseconds");
  if (uptime != null) lines.push("• Running for: " + formatDuration(uptime));
  const created = findField(data, "createdat");
  if (created != null) lines.push("• Created: " + formatDate(created));

  const deploymentFailed = findField(data, "deploymentfailed");
  const botCrashed = findField(data, "botcrashed");
  const usageWarning = findField(data, "usagewarning");
  if (deploymentFailed === true) lines.push("⚠️ Deployment history: A deployment failure was recorded. This does not by itself prove the current process is down.");
  else if (deploymentFailed === false) lines.push("• Deployment history: No deployment failure reported.");
  if (botCrashed === true) lines.push("⚠️ Crash history: A crash was recorded. The status above describes the current reported state.");
  else if (botCrashed === false) lines.push("• Crash history: No crash reported.");
  if (usageWarning === true) lines.push("⚠️ Resource warning: The host reported a usage warning.");
  else if (usageWarning === false) lines.push("• Resource warning: None reported.");

  const action = findField(data, "action");
  const phase = findField(data, "phase");
  if (action != null || phase != null) {
    lines.push("• Last recorded operation: " + [action ? readableValue("action", action) : null, phase ? readableValue("phase", phase) : null].filter(Boolean).join(" — "));
  }
  const requested = findField(data, "requestedat");
  if (requested != null) lines.push("• Operation requested: " + formatDate(requested));

  if (lines.length === 1 && includeExtras) {
    const extras = [];
    collect(data, extras);
    lines.push(...extras);
  }
  return lines.join("\n");
}

function prettyLogEntry(item) {
  if (typeof item === "string") {
    const text = item.trim();
    if (text.startsWith("{") || text.startsWith("[")) {
      try { return prettyLogEntry(JSON.parse(text)); } catch { return "A structured log entry was recorded, but its details couldn't be read."; }
    }
    return clean(text, 230);
  }
  if (!item || typeof item !== "object") return clean(item, 230);
  const timestamp = item.timestamp || item.time || item.createdAt;
  const level = item.level || item.severity;
  let message = item.message || item.msg || item.text || item.log;
  if (message && typeof message === "object") message = prettyLogEntry(message);
  if (typeof message === "string") {
    const trimmed = message.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try { message = prettyLogEntry(JSON.parse(trimmed)); } catch { message = "A structured event was recorded."; }
    }
  }
  const details = [timestamp ? clean(timestamp, 40) : null, level ? clean(String(level).toUpperCase(), 12) : null, message ? clean(message, 230) : null].filter(Boolean);
  if (details.length) return details.join(" · ");
  const safeFields = Object.entries(item).filter(([key]) => !hiddenKeys.has(keyName(key))).slice(0, 4);
  if (!safeFields.length) return "A log entry was recorded.";
  return safeFields.map(([key, value]) => label(key) + ": " + clean(typeof value === "object" ? "details available" : value, 70)).join(" · ");
}

function getLogLines(data) {
  if (typeof data === "string") return data.split(/\r?\n/).filter(Boolean).map(prettyLogEntry);
  if (Array.isArray(data)) return data.map(prettyLogEntry).filter(Boolean);
  if (data && typeof data === "object") {
    for (const key of ["logs", "lines", "items", "entries", "data", "results"]) {
      if (data[key] != null) { const lines = getLogLines(data[key]); if (lines.length) return lines; }
    }
    if (data.message || data.text || data.log) return [prettyLogEntry(data)];
  }
  return [];
}


const resourceAliases = {
  memoryusedmb: "memoryUsed",
  memoryused: "memoryUsed",
  memorylimitmb: "memoryLimit",
  memorylimit: "memoryLimit",
  memoryavailablemb: "memoryAvailable",
  ramusedmb: "memoryUsed",
  ramlimitmb: "memoryLimit",
  ramavailablemb: "memoryAvailable",
  cpuusedpercent: "cpuUsed",
  cpuusagepercent: "cpuUsed",
  cpupercent: "cpuUsed",
  cpulimitpercent: "cpuLimit",
  cpulimit: "cpuLimit",
  cpuavailablepercent: "cpuAvailable",
  storageusedmb: "storageUsed",
  diskusedmb: "storageUsed",
  storageused: "storageUsed",
  storagelimitmb: "storageLimit",
  disklimitmb: "storageLimit",
  storagelimit: "storageLimit",
  storageavailablemb: "storageAvailable",
  diskavailablemb: "storageAvailable",
  networkrxbytes: "networkRx",
  networkreceivedbytes: "networkRx",
  networktxbytes: "networkTx",
  networksentbytes: "networkTx",
};

function resourceKey(path) {
  const parts = String(path).split(".");
  const leaf = keyName(parts[parts.length - 1]);
  return resourceAliases[leaf] || null;
}

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return null;
  if (value < 1000) return value.toLocaleString("en") + " bytes";
  const units = ["KB", "MB", "GB", "TB"];
  let amount = value;
  let unit = -1;
  while (amount >= 1000 && unit < units.length - 1) {
    amount /= 1000;
    unit++;
  }
  return amount.toFixed(1) + " " + units[unit];
}

function formatMegabytes(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  if (number >= 1000) return (number / 1000).toFixed(1).replace(/\.0$/, "") + " GB";
  return number.toFixed(1).replace(/\.0$/, "") + " MB";
}

function formatPercent(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number.toFixed(2).replace(/0+$/, "").replace(/\.$/, "") + "%" : null;
}

function formatResources(data) {
  const found = {};
  const visit = (value, depth = 0) => {
    if (!value || typeof value !== "object" || depth > 6) return;
    for (const [key, child] of Object.entries(value)) {
      const metric = resourceKey(key);
      if (metric && (typeof child === "number" || typeof child === "string") && child !== "") {
        if (found[metric] === undefined) found[metric] = child;
      } else if (child && typeof child === "object") visit(child, depth + 1);
    }
  };
  visit(data);
  const lines = ["Resources"];
  const addCapacity = (name, usedValue, availableValue, limitValue, format) => {
    const used = format(usedValue), limit = format(limitValue);
    if (!used && availableValue == null && !limit) return;
    const rawUsed = Number(usedValue), rawLimit = Number(limitValue);
    const available = availableValue != null
      ? format(availableValue)
      : Number.isFinite(rawUsed) && Number.isFinite(rawLimit) && rawLimit >= rawUsed
        ? format(rawLimit - rawUsed) : null;
    const details = [];
    if (used) details.push("Used: " + used);
    if (available) details.push("Available: " + available);
    if (limit) details.push("Limit: " + limit);
    lines.push("• " + name + " — " + details.join(" · "));
  };
  addCapacity("RAM", found.memoryUsed, found.memoryAvailable, found.memoryLimit, formatMegabytes);
  addCapacity("Storage", found.storageUsed, found.storageAvailable, found.storageLimit, formatMegabytes);
  addCapacity("CPU", found.cpuUsed, found.cpuAvailable, found.cpuLimit, formatPercent);
  return lines.length > 1 ? lines.join("\n") : "Botkeep hasn't reported resource measurements for this app.";
}

function findNamedValue(value, names, depth = 0) {
  if (!value || typeof value !== "object" || depth > 7) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNamedValue(item, names, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  for (const [key, child] of Object.entries(value)) {
    if (names.includes(keyName(key))) return child;
  }
  for (const child of Object.values(value)) {
    const found = findNamedValue(child, names, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

function formatRunningCommit(data) {
  const commit = findNamedValue(data, [
    "runningcommitsha", "runningcommit", "deployedcommitsha", "deployedcommit",
    "runningrevision", "deployedrevision", "activerevision", "currentrunningcommitsha"
  ]);
  if (commit == null || commit === "") return "• Currently running commit: Not reported by Botkeep";
  if (typeof commit === "object") {
    const sha = commit.sha || commit.commitSha || commit.revision || commit.id;
    const message = commit.message || commit.commitMessage;
    if (!sha) return "• Currently running commit: Not reported by Botkeep";
    return "• Currently running commit: " + clean(sha, 40) + (message ? " — " + clean(message, 140) : "");
  }
  const message = findNamedValue(data, ["runningcommitmessage", "deployedcommitmessage", "runningrevisionmessage"]);
  return "• Currently running commit: " + clean(commit, 40) + (message ? " — " + clean(message, 140) : "");
}

function formatAppState(data) {
  const name = findField(data, "name") || findField(data, "workloadname") || "just.a.bot";
  const status = findField(data, "status") ?? findField(data, "state");
  const normalized = String(status ?? "").toLowerCase();
  if (["running", "online", "active", "ready", "healthy"].includes(normalized)) {
    return "🟢 " + clean(name, 100) + " — Running";
  }
  if (["starting", "booting", "initializing", "initialising", "provisioning"].includes(normalized)) {
    return "🟡 " + clean(name, 100) + " — Starting";
  }
  if (["restarting", "rebooting"].includes(normalized)) return "🟡 " + clean(name, 100) + " — Restarting";
  if (["stopping", "shutting_down", "terminating"].includes(normalized)) return "🟡 " + clean(name, 100) + " — Stopping";
  if (["queued", "pending", "deploying"].includes(normalized)) return "🟡 " + clean(name, 100) + " — Waiting to start";
  if (["stopped", "offline", "inactive"].includes(normalized)) return "🔴 " + clean(name, 100) + " — Stopped";
  if (["failed", "error", "crashed"].includes(normalized)) return "🔴 " + clean(name, 100) + " — Failed";
  return "ℹ️ " + clean(name, 100) + " — Status not reported by Botkeep";
}

function formatDashboard(data) {
  return [formatAppState(data), formatResources(data), formatRunningCommit(data)].join("\n\n");
}


export function formatPlainLanguage(input, action = "status") {
  let data = input;
  if (typeof data === "string") {
    const trimmed = data.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try { data = JSON.parse(trimmed); } catch { return "Botkeep sent information in a format I couldn’t read. Please try again."; }
    } else return clean(trimmed, 3400) || "The service returned an empty response.";
  }
  if (action === "dashboard") return formatDashboard(data);
  if (action === "logs") {
    const lines = getLogLines(data);
    return lines.length ? lines.slice(-30).map(line => "│ " + clean(line, 230)).join("\n") : "No recent log entries were provided.";
  }
  if (action === "status") return formatStatus(data);
  const rows = [];
  collect(data, rows);
  return rows.length ? rows.join("\n") : "Botkeep replied, but did not provide any readable details.";
}
