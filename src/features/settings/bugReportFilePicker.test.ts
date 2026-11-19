// ============================================================================
// FILE: src/features/settings/bugReportFilePicker.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for launching the native file picker when attaching logs or
//   screenshots to a bug report. Verifies synchronous launch inside the tap
//   handler, clean cancellation, friendly upgrade guidance when the native
//   module is missing on older binaries, and safe generic error copy.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { bugReportFilePickerErrorMessage, pickBugReportFiles } from './bugReportFilePicker';

// Verify the document picker invokes synchronously in the tap stack with safe options and returns chosen files
test('file picker launches in the tap call stack and returns selected files unchanged', async () => {
  const selected = { canceled: false as const, assets: [{ uri: 'file://report.txt', name: 'report.txt', lastModified: 0 }] };
  let launched = false;
  const pending = pickBugReportFiles(() => ({ getDocumentAsync: (options) => {
    launched = true;
    assert.equal(options.copyToCacheDirectory, true);
    assert.equal(options.multiple, true);
    assert.equal(options.base64, false);
    assert.ok(Array.isArray(options.type) && options.type.includes('text/plain'));

    return Promise.resolve(selected);
  } }));

  assert.equal(launched, true, 'Launching after an await would lose browser user activation');
  assert.equal(await pending, selected);
});

// Verify cancelling the native file picker resolves cleanly with the canceled result
test('canceling file selection remains a cancellation without adding files', async () => {
  const canceled = { canceled: true as const, assets: null };
  assert.equal(await pickBugReportFiles(() => ({ getDocumentAsync: async () => canceled })), canceled);
});

// Verify missing native picker errors tell the user an app update is needed and they can submit without files
test('missing native picker and legacy fallback explain the required installed-app update', async () => {
  for (const error of [new Error("Cannot find native module 'ExpoDocumentPicker'"), new Error('This feature needs a newer installed app.')]) {
    assert.throws(() => pickBugReportFiles(() => { throw error; }), (actual) => actual === error);
    assert.match(bugReportFilePickerErrorMessage(error), /updated installed app/);
    assert.match(bugReportFilePickerErrorMessage(error), /without attachments/);
  }

  const nativeError = new Error('This feature needs a newer installed app.');
  await assert.rejects(pickBugReportFiles(() => ({ getDocumentAsync: async () => { throw nativeError; } })), (actual) => actual === nativeError);
});

// Verify unexpected picker errors map to a calm retry message without leaking internal native details
test('other picker failures allow retry without exposing internal errors', () => {
  assert.equal(bugReportFilePickerErrorMessage(new Error('private native diagnostics')), 'The file picker could not be opened. Please try again.');
  assert.equal(bugReportFilePickerErrorMessage(null), 'The file picker could not be opened. Please try again.');
});
