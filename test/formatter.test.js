import test from "node:test";
import assert from "node:assert/strict";
import { formatPlainLanguage } from "../src/botkeep/formatter.js";

test("status is explained in normal English", () => {
  const output = formatPlainLanguage({
    application: {
      name: "just.a.bot",
      status: "running",
      runtime: "python",
      runtimeVersion: "3.13",
      sourceType: "github",
      repository: "justaskaspire/just.a.bot",
      branch: "main",
      startCommand: "python main.py",
      uptimeSeconds: 777,
      createdAt: "2026-12-12T12:41:55+00:00",
      deploymentFailed: true,
      botCrashed: true,
      usageWarning: true,
      action: "github-sync",
      phase: "complete",
      requestedAt: 1797200810015
    }
  });

  assert.match(output, /just\.a\.bot is currently running/i);
  assert.match(output, /Python 3\.13/);
  assert.match(output, /justaskaspire\/just\.a\.bot/);
  assert.match(output, /12 minutes, 57 seconds/);
  assert.match(output, /deployment failure was recorded/i);
  assert.match(output, /crash was recorded/i);
  assert.match(output, /resource warning/i);
  assert.doesNotMatch(output, /deploymentFailed|uptimeSeconds|requestedAt|github-sync|\{/);
});

test("private and internal fields are never displayed", () => {
  const output = formatPlainLanguage({
    status: "running",
    apiKey: "do-not-show-this",
    token: "secret-token",
    authorization: "Bearer private",
    environment: { PASSWORD: "private-password" },
    metadata: { internalId: "123456" }
  });
  assert.doesNotMatch(output, /do-not-show-this|secret-token|private-password|Bearer private|123456/);
});

test("JSON-formatted log entries become readable text", () => {
  const output = formatPlainLanguage({
    logs: [
      JSON.stringify({
        timestamp: "2026-12-13T10:00:00Z",
        level: "warning",
        message: "Queue is full",
        token: "never-display-this"
      })
    ]
  }, "logs");

  assert.match(output, /WARNING/);
  assert.match(output, /Queue is full/);
  assert.doesNotMatch(output, /\{|\}|token|never-display-this/);
});

test("ordinary log messages remain readable", () => {
  const output = formatPlainLanguage({ logs: ["Worker started", "Connected to Telegram"] }, "logs");
  assert.match(output, /Worker started/);
  assert.match(output, /Connected to Telegram/);
  assert.doesNotMatch(output, /\[/);
});


test("resource metrics are readable, converted, and deduplicated", () => {
  const output = formatPlainLanguage({
    "Memory Used Mb": 90.9,
    "Cpu Used Percent": 0.13,
    "Storage Used Mb": 80.7,
    "Network Rx Bytes": 805843877,
    "Network Tx Bytes": 121328437,
    "Memory Limit Mb": 512,
    "Cpu Limit Percent": 50,
    "Storage Limit Mb": 1024,
    resources: {
      "Memory Used Mb": 90.9,
      "Cpu Used Percent": 0.13,
      "Memory Limit Mb": 512,
      "Cpu Limit Percent": 50
    }
  }, "resources");

  assert.match(output, /Memory: 90\.9 MB of 512 MB/);
  assert.match(output, /CPU usage: 0\.13% \(limit: 50%\)/);
  assert.match(output, /Storage: 80\.7 MB of 1 GB/);
  assert.match(output, /Network received: 805\.8 MB/);
  assert.match(output, /Network sent: 121\.3 MB/);
  assert.equal((output.match(/Memory:/g) || []).length, 1);
  assert.equal((output.match(/CPU usage:/g) || []).length, 1);
  assert.doesNotMatch(output, /Memory Used Mb|Network Rx Bytes|\[object Object\]/);
});


test("combined dashboard shows RAM, storage, CPU capacity and the running revision only", () => {
  const output = formatPlainLanguage({
    application: { name: "just.a.bot", status: "starting" },
    memoryUsedMb: 90.9,
    memoryLimitMb: 512,
    storageUsedMb: 80.7,
    storageLimitMb: 1024,
    cpuUsedPercent: 12.5,
    cpuLimitPercent: 50,
    deployedCommitSha: "1234567890abcdef",
    deployedCommitMessage: "Fix Telegram handlers",
    latestCommitSha: "newer-but-not-running"
  }, "dashboard");
  assert.match(output, /just\.a\.bot/);
  assert.match(output, /Starting/i);
  assert.match(output, /RAM — Used: 90\.9 MB · Available: 421\.1 MB · Limit: 512 MB/);
  assert.match(output, /Storage — Used: 80\.7 MB · Available: 943\.3 MB · Limit: 1 GB/);
  assert.match(output, /CPU — Used: 12\.5% · Available: 37\.5% · Limit: 50%/);
  assert.match(output, /Currently running commit: 1234567890abcdef — Fix Telegram handlers/);
  assert.doesNotMatch(output, /newer-but-not-running/);
});

test("dashboard never substitutes GitHub's latest commit for the running revision", () => {
  const output = formatPlainLanguage({
    name: "just.a.bot",
    status: "running",
    latestCommitSha: "latest-from-GitHub"
  }, "dashboard");
  assert.match(output, /Currently running commit: Not reported by Botkeep/);
  assert.doesNotMatch(output, /latest-from-GitHub/);
});
