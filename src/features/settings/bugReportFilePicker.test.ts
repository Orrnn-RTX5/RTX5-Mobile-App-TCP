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
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  bugReportFilePickerErrorMessage,
  consumePendingBugReportMedia,
  pickBugReportFiles,
  pickBugReportMedia,
} from './bugReportFilePicker';

// Verify the document picker invokes synchronously in the tap stack with safe options and returns chosen files
test('file picker launches in the tap call stack and returns selected files unchanged', async () => {
  const selected = { canceled: false as const, assets: [{ uri: 'file://report.pdf', name: 'report.pdf', lastModified: 0 }] };
  let launched = false;
  const pending = pickBugReportFiles(() => ({ getDocumentAsync: (options) => {
    launched = true;
    assert.equal(options.copyToCacheDirectory, true);
    assert.equal(options.multiple, true);
    assert.equal(options.base64, false);
    assert.ok(Array.isArray(options.type));
    assert.ok(options.type.includes('image/png'));
    assert.ok(options.type.includes('image/jpeg'));
    assert.ok(options.type.includes('video/mp4'));
    assert.ok(options.type.includes('application/pdf'));
    assert.ok(!options.type.includes('image/webp'));
    assert.ok(!options.type.includes('video/quicktime'));
    assert.ok(!options.type.includes('video/webm'));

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
  for (const error of [
    new Error("Cannot find native module 'ExpoDocumentPicker'"),
    new Error("Cannot find native module 'ExponentImagePicker'"),
    new Error('This feature needs a newer installed app.'),
  ]) {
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

// Verify photo/screenshot gallery picker works across iOS PHPicker and Android Photo Picker + legacy fallback
test('media picker opens Photos/Screenshots gallery with iOS compatible export, Android legacy fallback, and filename synthesis', async () => {
  // iOS: requests compatible asset representation so HEIC/MOV screenshots export cleanly, and synthesizes names when omitted.
  const iosCalls: unknown[] = [];
  const iosResult = await pickBugReportMedia(
    { remainingSlots: 3, platformOs: 'ios' },
    () => ({
      launchImageLibraryAsync: async (opts) => {
        iosCalls.push(opts);
        return {
          canceled: false,
          assets: [
            { uri: 'file:///cache/IMG_1001.png', width: 1170, height: 2532, type: 'image', fileName: null, fileSize: 204800, mimeType: 'image/png' },
          ],
        };
      },
    }),
  );
  assert.equal(iosCalls.length, 1);
  assert.equal((iosCalls[0] as { allowsMultipleSelection?: boolean }).allowsMultipleSelection, true);
  assert.equal((iosCalls[0] as { selectionLimit?: number }).selectionLimit, 3);
  assert.equal((iosCalls[0] as { preferredAssetRepresentationMode?: string }).preferredAssetRepresentationMode, 'compatible');
  assert.equal((iosCalls[0] as { shouldDownloadFromNetwork?: boolean }).shouldDownloadFromNetwork, true);
  assert.equal((iosCalls[0] as { videoExportPreset?: number }).videoExportPreset, 2);
  assert.equal(iosResult.canceled, false);
  if (!iosResult.canceled) {
    assert.equal(iosResult.assets[0].name, 'IMG_1001.png');
    assert.equal(iosResult.assets[0].size, 204800);
    assert.equal(iosResult.assets[0].ownedCache, true);
  }

  // Android OEM ROM where modern Photo Picker (legacy: false) throws -> automatically retries with legacy: true.
  const androidLegacyFlags: boolean[] = [];
  const androidResult = await pickBugReportMedia(
    { remainingSlots: 2, platformOs: 'android' },
    () => ({
      launchImageLibraryAsync: async (opts) => {
        androidLegacyFlags.push(Boolean(opts?.legacy));
        if (!opts?.legacy) {
          throw new Error('ActivityNotFoundException: ACTION_PICK_IMAGES unavailable');
        }
        return {
          canceled: false,
          assets: [
            { uri: 'content://media/picker/0/1234', width: 1080, height: 2400, type: 'image', fileName: null, fileSize: 150000, mimeType: 'image/jpeg' },
          ],
        };
      },
    }),
  );
  assert.deepEqual(androidLegacyFlags, [false, true]);
  assert.equal(androidResult.canceled, false);
  if (!androidResult.canceled) {
    assert.equal(androidResult.assets[0].name, 'screenshot-1.jpg');
    assert.equal(androidResult.assets[0].size, 150000);
    assert.equal(androidResult.assets[0].ownedCache, false, 'content:// URIs must never be marked deletable cache');
  }

  // Android OEM document picker fallback when specific MIME array is rejected.
  const docCalls: unknown[] = [];
  const docResult = await pickBugReportFiles(
    () => ({
      getDocumentAsync: async (opts) => {
        docCalls.push(opts.type);
        if (docCalls.length === 1) throw new Error('Unsupported MIME filter');
        return { canceled: false, assets: [{ uri: 'file:///cache/shot.png', name: 'shot.png', lastModified: 0 }] };
      },
    }),
    'android',
  );
  assert.equal(docCalls.length, 2);
  assert.deepEqual(docCalls[1], ['image/*', 'video/*', 'application/pdf']);
  assert.equal(docResult.canceled, false);

  // Android killed-activity pending result recovery.
  const pendingAssets = await consumePendingBugReportMedia(
    () => ({
      launchImageLibraryAsync: async () => ({ canceled: true, assets: null }),
      getPendingResultAsync: async () => ({
        canceled: false,
        assets: [
          { uri: 'file:///cache/recovered.png', width: 1080, height: 2400, type: 'image', fileName: 'Screenshot 1.png', fileSize: 99000, mimeType: 'image/png' },
        ],
      }),
    }),
    'android',
  );
  assert.equal(pendingAssets.length, 1);
  assert.equal(pendingAssets[0].name, 'Screenshot 1.png');
});

// Verify BugReportScreen & bugReportAttachments harden read-only FileMode, URI normalization, and availability
test('BugReportScreen keeps screenshot upload enabled while options load and bugReportAttachments uses read-only handles + bounded decode', () => {
  const screenSrc = readFileSync(resolve(process.cwd(), 'src/features/settings/BugReportScreen.tsx'), 'utf8');
  const attachSrc = readFileSync(resolve(process.cwd(), 'src/features/settings/bugReportAttachments.ts'), 'utf8');

  // Attach buttons are only disabled when explicitly disabled by broker (not while options are still loading).
  assert.match(screenSrc, /options\?\.enabled === false/);
  assert.doesNotMatch(screenSrc, /const attachDisabled = !options\?\.enabled/);
  assert.match(screenSrc, /pickBugReportMedia/);
  assert.match(screenSrc, /pickBugReportFiles/);
  assert.match(screenSrc, /consumePendingBugReportMedia/);

  // bugReportAttachments reads via explicit ReadOnly mode (never default ReadWrite), normalizes spaced URIs,
  // supports RN Blob FileReader fallback without relying on Blob.arrayBuffer(), converts HEIC & WebP screenshots,
  // compresses >10 MB images, uses bounded 2048px decode to avoid OOM, and only deletes `file://` cache paths.
  assert.match(attachSrc, /FileMode\?\.ReadOnly \?\? 'r'/);
  assert.match(attachSrc, /nativeFile\.open\(readOnlyMode\)/);
  assert.match(attachSrc, /normalizeNativeFileUri/);
  assert.match(attachSrc, /readBlobHeaderBytes/);
  assert.match(attachSrc, /readAsArrayBuffer/);
  assert.match(attachSrc, /file\.uri\.startsWith\('file:\/\/'\)/);
  assert.match(attachSrc, /isConvertibleWebpHeader/);
  assert.match(attachSrc, /MAX_IMAGE_DECODE_DIMENSION = 2048/);
});
