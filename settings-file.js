// Settings file: ~/.config/safari-mcp/env, `KEY=VALUE` lines, or the file SAFARI_MCP_ENV_FILE names.
//
// Every setting is an environment variable, and a launcher that cannot set per-user variables
// (`brew services`, some launchd plists) could never turn one on. cli.js loads this file before
// importing index.js, which reads its variables once at import.
//
// The environment always wins: a variable already set, even to "", is never replaced by the file.
// Only SAFARI_MCP_*, MCP_* and SAFARI_PROFILE are taken, so the file cannot reach PATH or
// NODE_OPTIONS. The HTTP token stays out of it (SAFARI_MCP_HTTP_TOKEN_FILE may be named here), so
// the file holds no secret and needs no permission check.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as util from "node:util";

export const DEFAULT_SETTINGS_PATH_PARTS = [".config", "safari-mcp", "env"];

const REFUSED_KEYS = {
  SAFARI_MCP_HTTP_TOKEN: "the token stays out of the settings file; set SAFARI_MCP_HTTP_TOKEN_FILE to a file that holds it",
  SAFARI_MCP_ENV_FILE: "it names this file, so it only works as an environment variable",
};

const isAllowedKey = (key) => key.startsWith("SAFARI_MCP_") || key.startsWith("MCP_") || key === "SAFARI_PROFILE";

// Splits the parsed file into what to apply and what to ignore (with the reason). A key the
// environment already has is neither: the environment's value simply stays.
export function selectSettings(parsed, env) {
  const apply = {};
  const ignored = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (Object.hasOwn(REFUSED_KEYS, key)) ignored.push({ key, reason: REFUSED_KEYS[key] });
    else if (!isAllowedKey(key)) ignored.push({ key, reason: "only SAFARI_MCP_*, MCP_* and SAFARI_PROFILE are read" });
    else if (!Object.hasOwn(env, key)) apply[key] = value;
  }
  return { apply, ignored };
}

// Returns the file's text, null when the default file does not exist, and throws (naming the path)
// for a named file that is missing or any file that cannot be read.
function readSettingsText(path, named) {
  try {
    return readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  } catch (err) {
    if (err.code === "ENOENT" && !named) return null;
    throw new Error(`Cannot read the settings file ${path}: ${err.message}`, { cause: err });
  }
}

// Applies the settings file to `env` and returns the path used and the keys set. Parse errors in
// the file's lines are not reported: util.parseEnv skips what it cannot read. It exists from Node
// 20.12, so it is read off the namespace: a named import would fail the whole module on 20.0 to
// 20.11, instead of skipping the file.
export function loadSettingsFile(
  env = process.env,
  { home = homedir(), parseEnv: parse = util.parseEnv, log = (msg) => console.error(msg) } = {}
) {
  const named = env.SAFARI_MCP_ENV_FILE || null;
  const path = named ?? join(home, ...DEFAULT_SETTINGS_PATH_PARTS);
  const text = readSettingsText(path, named !== null);
  if (text === null) return { path: null, applied: [] };
  if (typeof parse !== "function") {
    log(`[Safari MCP] settings file ${path} skipped: reading it needs Node 20.12 or newer`);
    return { path: null, applied: [] };
  }

  const { apply, ignored } = selectSettings(parse(text), env);
  for (const { key, reason } of ignored) log(`[Safari MCP] settings file ${path}: ignored ${key} (${reason})`);
  Object.assign(env, apply);
  const applied = Object.keys(apply);
  if (applied.length && env.SAFARI_MCP_QUIET !== "1") log(`[Safari MCP] settings from ${path}: ${applied.join(", ")}`);
  return { path, applied };
}
