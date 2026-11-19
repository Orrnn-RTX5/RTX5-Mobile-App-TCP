#!/usr/bin/env node

/**
 * FILE: scripts/run-tsx-cli.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Cross-platform wrapper that locates and runs `tsx` (the TypeScript
 *   execution engine used to run `.ts` scripts and unit tests directly without
 *   a separate compile step).
 *   It prefers the exact version pinned in `WORKSPACE_TOOLCHAIN.json` (and
 *   fails loudly if a mismatched version is installed there) before falling
 *   back to the project's local `node_modules/tsx`.
 *
 * HOW TO RUN IT:
 *   node ./scripts/run-tsx-cli.js --test <path/to/file.test.ts>
 *   node ./scripts/run-tsx-cli.js <path/to/script.ts>
 *   (Used by `npm run test:quick`, `test:interaction`, `test:stability`, etc.)
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// Step 1: Check for a shared workspace toolchain manifest one folder above `rtx5-app`.
const projectRoot = path.resolve(__dirname, "..");
const repositoryRoot = path.resolve(projectRoot, "..");
const toolchainPath = path.join(repositoryRoot, "WORKSPACE_TOOLCHAIN.json");

let tsxCliPath = "";
if (fs.existsSync(toolchainPath)) {
  const toolchain = JSON.parse(fs.readFileSync(toolchainPath, "utf8"));
  const toolRoot = path.join(repositoryRoot, toolchain.jsToolchainDirectory);
  const toolPackagePath = path.join(toolRoot, "node_modules", "tsx", "package.json");
  if (fs.existsSync(toolPackagePath)) {
    const installedVersion = JSON.parse(fs.readFileSync(toolPackagePath, "utf8")).version;
    if (installedVersion !== toolchain.tsx) {
      console.error("The installed tsx version differs from WORKSPACE_TOOLCHAIN.json. Run the setup script.");
      process.exit(1);
    }
    tsxCliPath = require.resolve("tsx/cli", { paths: [toolRoot] });
  }
}

// Step 2: If no pinned workspace toolchain exists, fall back to the app's local `node_modules/tsx`.
if (!tsxCliPath) {
  try {
    tsxCliPath = require.resolve("tsx/cli", { paths: [projectRoot] });
  } catch {
    console.error("The tsx test runner is missing. Run npm install.");
    process.exit(1);
  }
}

// Step 3: Spawn `tsx` directly via Node with all forwarded CLI arguments and propagate its exit code.
const result = spawnSync(process.execPath, [tsxCliPath, ...process.argv.slice(2)], {
  cwd: process.cwd(),
  env: process.env,
  stdio: "inherit",
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
