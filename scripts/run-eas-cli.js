#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const easArgs = process.argv.slice(2);

if (easArgs.length === 0) {
  console.error("Usage: node ./scripts/run-eas-cli.js <eas command and arguments>");
  process.exit(1);
}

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
