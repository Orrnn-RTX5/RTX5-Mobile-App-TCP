/**
 * FILE: scripts/run-all-tests.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Discovers every `*.test.ts` and `*.test.tsx` file under `src/` and `tests/` and executes
 *   them through Node's built-in test runner powered by `tsx` (TypeScript
 *   executor) in batches of 24 files at a time.
 *   Batching keeps Windows command lines short and isolates memory usage across
 *   hundreds of test files. If any batch fails, it prints concise failing test
 *   lines and exits with code 1 after finishing all remaining batches.
 *
 * HOW TO RUN IT:
 *   npm test
 *   (or: node ./scripts/run-all-tests.js)
 */

const { existsSync, readFileSync, readdirSync } = require('node:fs');
const { dirname, join, relative } = require('node:path');
const { spawnSync } = require('node:child_process');

// Folders scanned for tests and maximum number of test files passed to each `tsx --test` process.
const PROJECT_ROOT = process.cwd();
const TEST_ROOTS = ['src', 'tests'];
const BATCH_SIZE = 24;

// Recursively scans `directory` and appends project-relative paths of all `*.test.ts` / `*.test.tsx` files to `output`.
const collectTests = (directory, output) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      collectTests(absolutePath, output);
      continue;
    }
    if (entry.isFile() && (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx'))) {
      output.push(relative(PROJECT_ROOT, absolutePath));
    }
  }
};

// Step 1: Collect and alphabetically sort every TypeScript test file for deterministic execution order.
const testFiles = [];
for (const root of TEST_ROOTS) {
  collectTests(join(PROJECT_ROOT, root), testFiles);
}
testFiles.sort();

if (testFiles.length === 0) {
  console.error('No TypeScript tests were found.');
  process.exit(1);
}

// Step 2: Locate the `tsx` CLI binary — preferring the pinned workspace toolchain, then local `node_modules`.
const repositoryRoot = dirname(PROJECT_ROOT);
const toolchainPath = join(repositoryRoot, 'WORKSPACE_TOOLCHAIN.json');
let tsxCliPath = '';

if (existsSync(toolchainPath)) {
  const toolchain = JSON.parse(readFileSync(toolchainPath, 'utf8'));
  const toolRoot = join(repositoryRoot, toolchain.jsToolchainDirectory);
  const toolPackagePath = join(toolRoot, 'node_modules', 'tsx', 'package.json');
  if (existsSync(toolPackagePath)) {
    const installedTsxVersion = JSON.parse(readFileSync(toolPackagePath, 'utf8')).version;
    if (installedTsxVersion !== toolchain.tsx) {
      console.error('The installed tsx version differs from WORKSPACE_TOOLCHAIN.json.');
      process.exit(1);
    }
    try {
      tsxCliPath = require.resolve('tsx/cli', { paths: [toolRoot] });
    } catch {}
  }
}

if (!tsxCliPath) {
  try {
    tsxCliPath = require.resolve('tsx/cli', { paths: [PROJECT_ROOT] });
  } catch {
    console.error('The tsx test runner is missing. Run npm install.');
    process.exit(1);
  }
}

// Step 3: Run tests in chunks of `BATCH_SIZE` and track whether any batch failed.
let failed = false;

for (let start = 0; start < testFiles.length; start += BATCH_SIZE) {
  const batch = testFiles.slice(start, start + BATCH_SIZE);
  const batchNumber = Math.floor(start / BATCH_SIZE) + 1;
  const batchCount = Math.ceil(testFiles.length / BATCH_SIZE);
  console.log(`Running test batch ${batchNumber}/${batchCount} (${batch.length} files)`);

  const result = spawnSync(
    process.execPath,
    [tsxCliPath, '--test', '--test-force-exit', ...batch],
    {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
    },
  );

  if (result.error) {
    console.error(`Test batch ${batchNumber} could not start:`, result.error.message);
    failed = true;
    continue;
  }
  if (result.status !== 0) {
    // Extract just the failing test summary lines when present so errors are easy to spot in long logs.
    if (result.stdout) {
      const failureSummary = result.stdout
        .split(/\r?\n/)
        .filter((line) => line.startsWith('✖ ') || line.startsWith('test at '));
      console.error(`Test batch ${batchNumber}/${batchCount} failed:`);
      console.error(failureSummary.length > 0 ? failureSummary.join('\n') : result.stdout);
    }
    if (result.stderr) process.stderr.write(result.stderr);
    failed = true;
  } else {
    console.log(`Test batch ${batchNumber}/${batchCount} passed.`);
  }
}

// Step 4: Exit non-zero if any batch failed; otherwise confirm total passing file count.
if (failed) {
  console.error('One or more test batches failed.');
  process.exit(1);
}

console.log(`All ${testFiles.length} test files passed.`);
