#!/usr/bin/env node
import { loadSettingsFile } from "./settings-file.js";

// Settings come first: index.js reads its environment variables once, when it is imported.
try {
  loadSettingsFile();
} catch (err) {
  console.error(`[Safari MCP] ${err.message}`);
  process.exit(1);
}

// `safari-mcp pair` must not start the server: importing index.js boots the Safari helper.
if (process.argv[2] === "pair") (await import("./pairing.js")).printPairingCode();
else await import("./index.js");
