const HIDDEN = /^(id|uuid|environment|env|secrets?|token|api.?key|password|authorization|metadata|links|url|headers?)$/i;
const LABELS = {
  status: "Status", state: "Status", name: "Application", workload: "Application",
  cpu: "CPU", cpuusage: "CPU usage", memory: "Memory", ram: "Memory",
  disk: "Disk", storage: "Storage", uptime: "Uptime", region: "Region",
  message: "Details", error: "Problem", note: "Note", used: "Used",
  total: "Total", available: "Available", limit: "Limit", usage: "Usage",
  createdat: "Created", updatedat: "Last updated", startedat: "Started",
  version: "Version", running: "Running"
};

function clean(value, limit = 220) {
  const text = String(value).replace(/[\\u0000-\\u001F\\u007F]/g, " ").replace(/\\s+/g, " ").trim();
  return text.length > limit ? text.slice(0, limit - 1) + "…" : text;
}

function humanLabel(key) {
  const compact = String(key).replace(/[_\\-\\s]/g, "").toLowerCase();
  if (LABELS[compact]) return LABELS[compact];
  return String(key).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\\-]+/g, " ")
    .replace(/\\b\\w/g, c => c.toUpperCase());
}

function friendlyValue(key, value) {
  if (value == null || value === "") return "Not available";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "Not available";
  if (typeof value === "string") {
    const text = clean(value, 260);
    if (/^(running|online|active|ready|healthy)$/i.test(text)) return "Running normally";
    if (/^(stopped|offline|inactive)$/i.test(text)) return "Stopped";
    if (/^(failed|error|crashed)$/i.test(text)) return "Not running — an error was reported";
    return text;
  }
  if (Array.isArray(value)) return value.length ? value.map(v => typeof v === "object" ? "item" : clean(v, 70)).slice(0, 8).join(", ") : "None";
  return null;
}

function collect(value, rows, depth = 0) {
  if (!value || typeof value !== "object" || depth > 4 || rows.length >= 18) return;
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 8)) {
      if (typeof item === "object") collect(item, rows, depth + 1);
      else rows.push("• " + clean(item, 220));
    }
    return;
  }
  const entries = Object.entries(value).filter(([key]) => !HIDDEN.test(key));
  entries.sort((a, b) => Number(/status|state|name|message|error/i.test(b[0])) - Number(/status|state|name|message|error/i.test(a[0])));
  for (const [key, child] of entries) {
    if (rows.length >= 18) break;
    const valueText = friendlyValue(key, child);
    if (valueText !== null) rows.push("• " + humanLabel(key) + ": " + valueText);
    else collect(child, rows, depth + 1);
  }
}

function logLines(data) {
  if (typeof data === "string") return data.split(/\\r?\\n/).filter(Boolean);
  if (Array.isArray(data)) return data.map(item => {
    if (typeof item === "string") return item;
    if (item && typeof item === "object") return [item.timestamp || item.time, item.level, item.message || item.text || item.log].filter(Boolean).join(" — ");
    return String(item);
  }).filter(Boolean);
  if (data && typeof data === "object") {
    for (const key of ["logs", "lines", "items", "entries", "data", "results"]) {
      if (data[key] != null) { const found = logLines(data[key]); if (found.length) return found; }
    }
    if (data.message || data.text || data.log) return [String(data.message || data.text || data.log)];
  }
  return [];
}

export function formatPlainLanguage(input, action = "status") {
  let data = input;
  if (typeof data === "string") {
    const trimmed = data.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try { data = JSON.parse(trimmed); } catch { return clean(trimmed, 3400) || "The service returned an empty response."; }
    } else {
      return clean(trimmed, 3400) || "The service returned an empty response.";
    }
  }

  if (action === "logs") {
    const lines = logLines(data);
    return lines.length ? lines.slice(-30).map(line => "│ " + clean(line, 230)).join("\\n") : "No recent log entries were provided.";
  }

  const rows = [];
  collect(data, rows);
  if (!rows.length) return "Botkeep replied, but did not provide any readable details.";
  return rows.join("\\n");
}
