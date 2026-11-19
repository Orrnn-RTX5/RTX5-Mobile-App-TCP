// ============================================================================
// FILE: tests/support/chartSourceTestUtils.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides static source-code inspection helpers used across the
//   `tests/chart-webview/*.test.ts` suite to verify contracts in the native
//   Chart screen (`src/features/chart/ChartScreen.native.tsx`) and its embedded
//   WebView HTML/JavaScript runtime (`src/features/chart/rendering/ChartWebViewHtml.ts`):
//     1. `readChartScreenSource()`:
//        Resolves and reads `ChartScreen.native.tsx` and `ChartWebViewHtml.ts`
//        from disk and concatenates their UTF-8 source text so tests can inspect
//        both the React Native bridge and the inline WebView script together.
//     2. `extractFunctionBody(source, functionName)`:
//        Locates `function <functionName>` inside a source string and walks
//        matching `{ ... }` braces to return only that function's inner body
//        for targeted assertions.
//     3. `assertSourceContains` & `assertSourceOmits`:
//        Assert that a source snippet matches (`assert.match`) or does not
//        match (`assert.doesNotMatch`) a regular expression contract.
//
//   Note: This is a Node.js test-support utility that inspects UI/WebView
//   source files on disk; it does not run inside the mobile UI at runtime.
// ============================================================================

// Strict assertion helpers from Node.js used to verify file existence, brace matching, and regex patterns.
import assert from 'node:assert/strict';

// Synchronous filesystem helpers used to check candidate file paths and read source files as UTF-8 text.
import { existsSync, readFileSync } from 'node:fs';

// Path resolver used to construct absolute paths from `process.cwd()`.
import { resolve } from 'node:path';

// Reads and concatenates the source code of `ChartScreen.native.tsx` and `ChartWebViewHtml.ts`.
export const readChartScreenSource = (): string => {
  // Candidate absolute paths for `ChartScreen.native.tsx` when running from either the repo root or a parent workspace.
  const chartScreenCandidates = [
    resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
    resolve(process.cwd(), 'rtx5-app/src/features/chart/ChartScreen.native.tsx'),
  ];

  // Candidate absolute paths for `ChartWebViewHtml.ts` when running from either the repo root or a parent workspace.
  const webViewHtmlCandidates = [
    resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'),
    resolve(process.cwd(), 'rtx5-app/src/features/chart/rendering/ChartWebViewHtml.ts'),
  ];

  // Pick the first candidate path for `ChartScreen.native.tsx` that exists on disk.
  const chartScreenPath = chartScreenCandidates.find((candidate) => existsSync(candidate));

  // Pick the first candidate path for `ChartWebViewHtml.ts` that exists on disk.
  const webViewHtmlPath = webViewHtmlCandidates.find((candidate) => existsSync(candidate));

  // Fail fast if `ChartScreen.native.tsx` could not be found from the current working directory.
  assert.ok(chartScreenPath, 'ChartScreen.native.tsx was not found from the test working directory');

  // Read the native Chart screen TypeScript/JSX source text as UTF-8.
  const chartScreenSource = readFileSync(chartScreenPath, 'utf8');

  // Read the WebView HTML/JS template source text as UTF-8 if found, or fall back to an empty string.
  const webViewHtmlSource = webViewHtmlPath ? readFileSync(webViewHtmlPath, 'utf8') : '';

  // Return both source files joined by a newline so tests can search across the combined React Native + WebView bridge code.
  return `${chartScreenSource}\n${webViewHtmlSource}`;
};

// Extracts the inner body (between the outer `{` and matching `}`) of a named `function <functionName>` declaration.
export const extractFunctionBody = (source: string, functionName: string): string => {
  // Find the starting character index of `function <functionName>` in `source`.
  const functionStart = source.indexOf(`function ${functionName}`);

  // Fail if the target function declaration does not exist in `source`.
  assert.notEqual(functionStart, -1, `function ${functionName} was not found`);

  // Find the opening curly brace `{` of the function body starting from `functionStart`.
  const openBrace = source.indexOf('{', functionStart);

  // Fail if no opening brace `{` follows the function signature.
  assert.notEqual(openBrace, -1, `function ${functionName} has no opening brace`);

  // Track nested curly-brace depth so inner blocks (`if`, `for`, object literals) do not prematurely end extraction.
  let depth = 0;

  // Scan character by character starting at the function's opening `{`.
  for (let index = openBrace; index < source.length; index += 1) {
    // Read the character at the current scan position.
    const char = source[index];
    if (char === '{') {
      // Increment nesting depth on every opening brace `{`.
      depth += 1;
    } else if (char === '}') {
      // Decrement nesting depth on every closing brace `}`.
      depth -= 1;

      // When `depth` returns to `0`, we have reached the matching closing brace of `functionName`.
      if (depth === 0) {
        // Return the substring strictly inside the function's outer `{ ... }` braces.
        return source.slice(openBrace + 1, index);
      }
    }
  }

  // Fail if the end of `source` was reached before the function's opening brace was closed.
  assert.fail(`function ${functionName} body was not closed`);
};

// Asserts that `source` matches the regular expression `pattern`, reporting `label` on failure.
export const assertSourceContains = (
  // Source text to search (full file or extracted function body).
  source: string,

  // Regular expression that must match inside `source`.
  pattern: RegExp,

  // Descriptive contract message shown if `pattern` is not found.
  label: string,
): void => {
  // Delegate to Node's strict `assert.match`.
  assert.match(source, pattern, label);
};

// Asserts that `source` does NOT match the regular expression `pattern`, reporting `label` on failure.
export const assertSourceOmits = (
  // Source text to search (full file or extracted function body).
  source: string,

  // Regular expression that must NOT match anywhere inside `source`.
  pattern: RegExp,

  // Descriptive contract message shown if the forbidden `pattern` is found.
  label: string,
): void => {
  // Delegate to Node's strict `assert.doesNotMatch`.
  assert.doesNotMatch(source, pattern, label);
};

