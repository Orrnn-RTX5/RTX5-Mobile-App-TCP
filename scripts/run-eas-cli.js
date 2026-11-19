#!/usr/bin/env node

/**
 * FILE: scripts/run-eas-cli.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Cross-platform wrapper that locates and executes Expo's `eas-cli` with
 *   whatever arguments are passed to it (builds, updates, store submissions).
 *   It searches in order:
 *     1. The pinned workspace toolchain (`WORKSPACE_TOOLCHAIN.json`)
 *     2. Global npm packages (`%APPDATA%\npm\node_modules`) or local `node_modules`
 *     3. The `eas` / `eas.cmd` binary on the system `PATH`
 *   This guarantees every developer runs the exact team-approved EAS CLI version.
 *
 * HOW TO RUN IT:
 *   node ./scripts/run-eas-cli.js <eas subcommand and flags>
 *   (Used by `npm run build:*`, `npm run submit:*`, and `scripts/eas-update.js`.)
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// Step 1: Ensure the caller passed at least one EAS CLI subcommand/flag.
const easArgs = process.argv.slice(2);

if (easArgs.length === 0) {
  console.error("Usage: node ./scripts/run-eas-cli.js <eas command and arguments>");
  process.exit(1);
}

// Step 2: Try resolving `eas-cli` from the workspace's pinned toolchain directory first.
const toolchainPath = path.resolve(__dirname, "..", "..", "WORKSPACE_TOOLCHAIN.json");
let easCliPath = null;

if (fs.existsSync(toolchainPath)) {
  try {
    const toolchain = JSON.parse(fs.readFileSync(toolchainPath, "utf8"));
    const repositoryRoot = path.dirname(toolchainPath);
    const toolRoot = path.join(repositoryRoot, toolchain.jsToolchainDirectory);
    const easPackagePath = path.join(toolRoot, "node_modules", "eas-cli", "package.json");
    if (fs.existsSync(easPackagePath)) {
      easCliPath = require.resolve("eas-cli/bin/run", { paths: [toolRoot] });
    }
  } catch {}
}

// Step 3: Fall back to Windows global npm packages or the current project's `node_modules`.
if (!easCliPath) {
  const globalNpmModules = path.join(
    process.env.APPDATA || "",
    "npm",
    "node_modules",
  );
  try {
    easCliPath = require.resolve("eas-cli/bin/run", {
      paths: [globalNpmModules, process.cwd()],
    });
  } catch {}
}

// Step 4: Spawn the resolved JS entry directly with Node, or fall back to `eas` on the system PATH.
const result = easCliPath
  ? spawnSync(process.execPath, [easCliPath, ...easArgs], {
      cwd: process.cwd(),
      env: process.env,
      stdio: "inherit",
    })
  : spawnSync(process.platform === "win32" ? "eas.cmd" : "eas", easArgs, {
      cwd: process.cwd(),
      env: process.env,
      shell: process.platform === "win32",
      stdio: "inherit",
    });

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
