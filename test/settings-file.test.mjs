#!/usr/bin/env node
/**
 * Tests for the settings file (~/.config/safari-mcp/env): which keys it may set, that the
 * environment wins, and how a missing, unreadable or named file is handled.
 *
 * Run:  node --test test/settings-file.test.mjs
 */
import assert from "node:assert";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_SETTINGS_PATH_PARTS, loadSettingsFile, selectSettings } from "../settings-file.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "cli.js");

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "safari-mcp-settings-"));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function writeDefaultFile(home, content) {
  const path = join(home, ...DEFAULT_SETTINGS_PATH_PARTS);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

test("selectSettings keeps allowed keys", () => {
  const parsed = { SAFARI_MCP_ALLOW_USER_TABS: "1", MCP_MAX_TABS: "4", SAFARI_PROFILE: "Work" };
  const { apply, ignored } = selectSettings(parsed, {});
  assert.deepStrictEqual(apply, parsed);
  assert.deepStrictEqual(ignored, []);
});

test("selectSettings: environment wins, even when empty", () => {
  const { apply, ignored } = selectSettings({ SAFARI_MCP_QUIET: "1", MCP_DEBUG: "1" }, { SAFARI_MCP_QUIET: "" });
  assert.deepStrictEqual(apply, { MCP_DEBUG: "1" });
  assert.deepStrictEqual(ignored, []);
});

test("selectSettings ignores unrelated keys", () => {
  const { apply, ignored } = selectSettings({ PATH: "/x", NODE_OPTIONS: "--inspect" }, {});
  assert.deepStrictEqual(apply, {});
  assert.deepStrictEqual(ignored.map((i) => i.key), ["PATH", "NODE_OPTIONS"]);
});

test("selectSettings refuses the token and the file pointer", () => {
  const token = "a".repeat(64);
  const { apply, ignored } = selectSettings(
    { SAFARI_MCP_HTTP_TOKEN: token, SAFARI_MCP_ENV_FILE: "/x", SAFARI_MCP_HTTP_TOKEN_FILE: "/t" },
    {}
  );
  assert.deepStrictEqual(apply, { SAFARI_MCP_HTTP_TOKEN_FILE: "/t" });
  assert.deepStrictEqual(ignored.map((i) => i.key), ["SAFARI_MCP_HTTP_TOKEN", "SAFARI_MCP_ENV_FILE"]);
  assert.match(ignored[0].reason, /SAFARI_MCP_HTTP_TOKEN_FILE/);
  assert.ok(ignored.every((i) => !i.reason.includes(token)), "the token value must not be echoed");
});

test("loadSettingsFile applies the default file", () => {
  const tmp = tempDir();
  try {
    writeDefaultFile(
      tmp.dir,
      "﻿SAFARI_MCP_ALLOW_USER_TABS=1\r\n# comment\r\nMCP_MAX_TABS = 4 # tail\r\nPATH=/evil\r\n"
    );
    const env = {};
    const log = [];
    const result = loadSettingsFile(env, { home: tmp.dir, log: (m) => log.push(m) });
    assert.deepStrictEqual(env, { SAFARI_MCP_ALLOW_USER_TABS: "1", MCP_MAX_TABS: "4" });
    assert.deepStrictEqual([...result.applied].sort(), ["MCP_MAX_TABS", "SAFARI_MCP_ALLOW_USER_TABS"]);
    assert.ok(log.some((l) => l.includes("PATH")), "names the ignored key");
    assert.ok(log.some((l) => l.includes("settings from")), "prints a summary");
  } finally {
    tmp.cleanup();
  }
});

test("loadSettingsFile: missing default file is silent", () => {
  const tmp = tempDir();
  try {
    const env = {};
    const log = [];
    const result = loadSettingsFile(env, { home: tmp.dir, log: (m) => log.push(m) });
    assert.deepStrictEqual(result, { path: null, applied: [] });
    assert.deepStrictEqual(log, []);
    assert.deepStrictEqual(env, {});
  } finally {
    tmp.cleanup();
  }
});

test("loadSettingsFile: SAFARI_MCP_ENV_FILE names the file", () => {
  const tmp = tempDir();
  try {
    writeDefaultFile(tmp.dir, "MCP_MAX_TABS=1\n");
    const named = join(tmp.dir, "other-env");
    writeFileSync(named, "MCP_MAX_TABS=9\n");
    const env = { SAFARI_MCP_ENV_FILE: named };
    const result = loadSettingsFile(env, { home: tmp.dir, log: () => {} });
    assert.strictEqual(env.MCP_MAX_TABS, "9");
    assert.strictEqual(result.path, named);
  } finally {
    tmp.cleanup();
  }
});

test("loadSettingsFile: empty SAFARI_MCP_ENV_FILE means default", () => {
  const tmp = tempDir();
  try {
    writeDefaultFile(tmp.dir, "MCP_MAX_TABS=3\n");
    const env = { SAFARI_MCP_ENV_FILE: "" };
    loadSettingsFile(env, { home: tmp.dir, log: () => {} });
    assert.strictEqual(env.MCP_MAX_TABS, "3");
  } finally {
    tmp.cleanup();
  }
});

test("loadSettingsFile throws for a missing named file", () => {
  const missing = join(tmpdir(), "safari-mcp-no-such-dir", "env");
  assert.throws(() => loadSettingsFile({ SAFARI_MCP_ENV_FILE: missing }, { log: () => {} }), (err) => err.message.includes(missing));
});

test("loadSettingsFile throws for a directory", () => {
  const tmp = tempDir();
  try {
    const path = join(tmp.dir, ...DEFAULT_SETTINGS_PATH_PARTS);
    mkdirSync(path, { recursive: true });
    assert.throws(() => loadSettingsFile({}, { home: tmp.dir, log: () => {} }), (err) => err.message.includes(path));
  } finally {
    tmp.cleanup();
  }
});

test("loadSettingsFile without parseEnv skips with one log line", () => {
  const tmp = tempDir();
  try {
    writeDefaultFile(tmp.dir, "MCP_MAX_TABS=3\n");
    const env = {};
    const log = [];
    loadSettingsFile(env, { home: tmp.dir, parseEnv: null, log: (m) => log.push(m) });
    assert.deepStrictEqual(env, {});
    assert.strictEqual(log.length, 1);
    assert.match(log[0], /20\.12/);
  } finally {
    tmp.cleanup();
  }
});

test("loadSettingsFile honors SAFARI_MCP_QUIET from the file", () => {
  const tmp = tempDir();
  try {
    writeDefaultFile(tmp.dir, "SAFARI_MCP_QUIET=1\nMCP_MAX_TABS=3\n");
    const env = {};
    const log = [];
    loadSettingsFile(env, { home: tmp.dir, log: (m) => log.push(m) });
    assert.strictEqual(env.MCP_MAX_TABS, "3");
    assert.deepStrictEqual(log, []);
  } finally {
    tmp.cleanup();
  }
});

test("cli.js exits on a bad settings file", () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("SAFARI_MCP_")));
  env.SAFARI_MCP_ENV_FILE = "/nonexistent/x";
  const run = spawnSync(process.execPath, [CLI], { env, encoding: "utf8", timeout: 5000 });
  assert.strictEqual(run.status, 1);
  assert.match(run.stderr, /\/nonexistent\/x/);
  assert.strictEqual(run.stdout, "");
});
