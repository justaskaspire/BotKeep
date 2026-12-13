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
