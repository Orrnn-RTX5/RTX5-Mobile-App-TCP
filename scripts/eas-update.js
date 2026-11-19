#!/usr/bin/env node

/**
 * FILE: scripts/eas-update.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Safe release wrapper for publishing Over-The-Air (OTA) JavaScript updates
 *   via Expo Application Services (EAS Update) to `preview`, `staging`, or
 *   `production`.
 *   Before publishing, it blocks accidental overrides of protected flags
 *   (`--branch`, `--channel`, `--environment`, `--platform`, `--runtime-version`),
 *   validates EAS environment variables, prints the release context, and runs
 *   native-change safety checks so an incompatible JS bundle is never pushed to
 *   existing installed apps.
 *
 * HOW TO RUN IT:
 *   npm run update:preview -- --message "Fix quote flicker"
 *   npm run update:staging -- --message "Release candidate"
 *   npm run update:prod    -- --message "Hotfix chart overlay"
 *
 * KEY ENVIRONMENT VARIABLES READ:
 *   - `RTX5_OTA_BASE_REF`: optional git ref to diff against for native-change checks
 *     on non-production channels (production always runs the check).
 *   - `CI`: defaults to `"1"` so EAS CLI runs non-interactively.
 */

const { spawnSync } = require("node:child_process");
const path = require("node:path");

// Step 1: Parse and validate the target release channel (`prod` is accepted as shorthand for `production`).
const CHANNELS = new Set(["preview", "staging", "production"]);
const channelArg = process.argv[2];
const channel = channelArg === "prod" ? "production" : channelArg;

if (!CHANNELS.has(channel)) {
  console.error("Usage: node ./scripts/eas-update.js <preview|staging|production> [eas update flags]");
  process.exit(1);
}

// Step 2: Lock down core EAS Update routing flags and reject callers trying to override them manually.
const updateArgs = ["update", "--channel", channel, "--environment", channel, "--platform", "all"];

const extraArgs = process.argv.slice(3);
const protectedFlags = [
  "--branch",
  "--channel",
  "--environment",
  "--platform",
  "--runtime-version",
];
const protectedOverride = extraArgs.find((arg) =>
  protectedFlags.some((flag) => arg === flag || arg.startsWith(`${flag}=`)),
);
if (protectedOverride) {
  console.error(
    `Refusing protected OTA override ${protectedOverride}. The selected script owns channel, environment, platform, and runtime policy.`,
  );
  process.exit(2);
}

updateArgs.push(...extraArgs);

// Run EAS and preflight scripts in non-interactive CI mode unless the caller explicitly overrode `CI`.
const env = {
  ...process.env,
  CI: process.env.CI || "1",
};

// Runs a helper Node script synchronously and aborts immediately if it exits with a non-zero status.
const runNodeScript = (scriptPath, scriptArgs = []) => {
  const result = spawnSync(process.execPath, [scriptPath, ...scriptArgs], {
    env,
    stdio: "inherit",
  });

  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }

  if ((result.status ?? 1) !== 0) {
    process.exit(result.status ?? 1);
  }
};

// Step 3: Execute OTA preflight checks (EAS env vars, release context summary, and native safety check).
const otaScriptsDir = path.join(__dirname, "ota");
runNodeScript(path.join(otaScriptsDir, "check-eas-env.js"), [channel]);
runNodeScript(path.join(otaScriptsDir, "print-update-context.js"), ["--channel", channel]);

if (channel === "production" || process.env.RTX5_OTA_BASE_REF) {
  runNodeScript(path.join(otaScriptsDir, "check-ota-safety.js"));
} else {
  console.warn(
    "[OTA safety] Skipped native-change comparison for non-production update because RTX5_OTA_BASE_REF is not set.",
  );
}

// Step 4: Hand off to the EAS CLI wrapper to publish the OTA update and propagate its exit code.
const easWrapper = path.join(__dirname, "run-eas-cli.js");
const result = spawnSync(process.execPath, [easWrapper, ...updateArgs], {
  env,
  stdio: "inherit",
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
