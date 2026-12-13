const hiddenKeys = ["id", "uuid", "environment", "env", "secrets", "secret", "token", "apikey", "password", "authorization", "metadata", "links", "url", "headers"];
const labels = { status: "Status", state: "Status", name: "Application", workload: "Application", cpu: "CPU", memory: "Memory", ram: "Memory", disk: "Disk", storage: "Storage", uptime: "Uptime", region: "Region", message: "Details", error: "Problem", note: "Note", used: "Used", total: "Total", available: "Available", limit: "Limit", usage: "Usage" };

function clean(value, limit = 220) {
  const text = Array.from(String(value)).filter(ch => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127).join("").trim().split(" ").filter(Boolean).join(" ");
  return text.length > limit ? text.slice(0, limit - 1) + "…" : text;
}

function label(key) {
  const compact = String(key).replaceAll("_", "").replaceAll("-", "").toLowerCase();
  if (labels[compact]) return labels[compact];
  return String(key).replaceAll("_", " ").replaceAll("-", " ");
}

function valueText(value) {
  if (value == null || value === "") return "Not available";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    const text = clean(value, 260);
    if (["running", "online", "active", "ready", "healthy"].includes(text.toLowerCase())) return "Running normally";
    if (["stopped", "offline", "inactive"].includes(text.toLowerCase())) return "Stopped";
    if (["failed", "error", "crashed"].includes(text.toLowerCase())) return "Not running — an error was reported";
    return text;
  }
  if (Array.isArray(value)) return value.length ? value.slice(0, 8).map(v => typeof v === "object" ? "item" : clean(v, 70)).join(", ") : "None";
  return null;
}

function collect(value, rows, depth = 0) {
  if (!value || typeof value !== "object" || depth > 4 || rows.length >= 18) return;
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 8)) {
      if (typeof item === "object") collect(item, rows, depth + 1);
      else rows.push("• " + clean(item));
    }
    return;
  }
  const entries = Object.entries(value).filter(([key]) => !hiddenKeys.includes(key.toLowerCase().replaceAll("_", "").replaceAll("-", "")));
  entries.sort((a, b) => Number(["status", "state", "name", "message", "error"].includes(b[0].toLowerCase())) - Number(["status", "state", "name", "message", "error"].includes(a[0].toLowerCase())));
  for (const [key, child] of entries) {
    if (rows.length >= 18) break;
    const readable = valueText(child);
    if (readable !== null) rows.push("• " + label(key) + ": " + readable);
    else collect(child, rows, depth + 1);
  }
}

function getLogLines(data) {
  if (typeof data === "string") return data.split(String.fromCharCode(10)).filter(Boolean);
  if (Array.isArray(data)) return data.map(item => {
    if (typeof item === "string") return item;
    if (item && typeof item === "object") return [item.timestamp || item.time, item.level, item.message || item.text || item.log].filter(Boolean).join(" — ");
    return String(item);
  }).filter(Boolean);
  if (data && typeof data === "object") {
    for (const key of ["logs", "lines", "items", "entries", "data", "results"]) {
      if (data[key] != null) { const lines = getLogLines(data[key]); if (lines.length) return lines; }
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
    } else return clean(trimmed, 3400) || "The service returned an empty response.";
  }
  if (action === "logs") {
    const lines = getLogLines(data);
    return lines.length ? lines.slice(-30).map(line => "│ " + clean(line, 230)).join(String.fromCharCode(10)) : "No recent log entries were provided.";
  }
  const rows = [];
  collect(data, rows);
  return rows.length ? rows.join(String.fromCharCode(10)) : "Botkeep replied, but did not provide any readable details.";
}
