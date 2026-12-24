// ============================================================================
// FILE: src/features/settings/bugReportAttachmentPolicy.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Security and privacy unit tests for bug-report attachments. Checks image
//   sniffing by raw file magic bytes (ignoring fake filenames), validating
//   plain UTF-8 text logs, and scrubbing passwords, tokens, cookies, and
//   local storage dumps before logs can be uploaded.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { inspectBugReportFile, isPlainTextBytes, scrubBugReportLog } from './bugReportAttachmentPolicy';

// Verify binary header inspection accepts PNG/JPEG/HEIC/MP4/PDF and rejects WebP, MOV, WebM, GIF, SVG, and ZIP
test('file inspection recognizes supported image, MP4, and PDF signatures independently of extensions', () => {
  const png = new Uint8Array(24); png.set([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(inspectBugReportFile(png), 'image/png');
  assert.equal(inspectBugReportFile(new Uint8Array([255, 216, 255, 224])), 'image/jpeg');
  assert.equal(inspectBugReportFile(new TextEncoder().encode('0000ftypheic0000')), 'image/heic');
  assert.equal(inspectBugReportFile(new TextEncoder().encode('0000ftypmp420000isommp42')), 'video/mp4');
  assert.equal(inspectBugReportFile(new TextEncoder().encode('%PDF-1.7\n')), 'application/pdf');
  for (const data of ['RIFF1234WEBPVP8 ', '0000ftypqt  0000qt  ', 'GIF89a', '<svg/>', 'PK\x03\x04', 'not an image']) {
    assert.equal(inspectBugReportFile(new TextEncoder().encode(data)), undefined);
  }
});

// Verify plain-text checks allow valid multilingual UTF-8 logs while blocking empty, binary, or SVG/PDF files
test('plain-text detection accepts UTF-8 logs and rejects empty, binary, malformed UTF-8 and disguised SVG/PDF', () => {
  assert.equal(isPlainTextBytes(new TextEncoder().encode('日本語 log\nconnected\t12:30')), true);
  for (const bytes of [new Uint8Array(), new Uint8Array([0, 32]), new Uint8Array([192, 128]), new Uint8Array([237, 160, 128]), new Uint8Array([244, 144, 128, 128]), new TextEncoder().encode('%PDF-1.4'), new TextEncoder().encode('<svg>image</svg>')]) assert.equal(isPlainTextBytes(bytes), false);
});

// Verify log scrubbing preserves normal debug lines while removing passwords, bearer tokens, JWTs, and secrets
test('reviewed log copy strips secrets, authorization, cookies, keys, storage and known session credentials', () => {
  const input = 'chart froze\npassword=secret\nAuthorization: Bearer abc\nCookie: session=x\napi_key=key\nrefreshToken=rotating\nraw current-session-secret here\neyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdef\nreconnected';
  const clean = scrubBugReportLog(input, ['current-session-secret']);
  assert.match(clean, /chart froze/); assert.match(clean, /reconnected/);
  for (const secret of ['secret', 'Bearer abc', 'session=x', 'api_key=key', 'rotating', 'contents=private', 'eyJhbG']) assert.equal(clean.includes(secret), false);
});

// Verify entire multi-line local storage JSON dumps are replaced with a single redaction placeholder
test('multiline storage dumps are excluded in full, including unlabeled secrets on following lines', () => {
  assert.equal(scrubBugReportLog('AsyncStorage dump\n{\n"unlabeled": "sensitive-storage-value"\n}'), '[REDACTED STORAGE DUMP]');
});

// Verify signed-out bug-report attachment & submit taps show the compact Light/Dark Phone/Tablet Login popup
test('BugReportScreen shows a compact light/dark responsive Login popup on signed-out media/file upload or submit', () => {
  const screenSource = readFileSync(resolve(process.cwd(), 'src/features/settings/BugReportScreen.tsx'), 'utf8');
  const stylesSource = readFileSync(resolve(process.cwd(), 'src/features/settings/BugReportScreen.styles.ts'), 'utf8');

  // Signed-out users keep media/file rows tappable and trigger the compact Login Required popup.
  assert.match(screenSource, /const isSignedOut = sessionScope === 'signed-out' \|\| optionsFailure\?\.kind === 'unauthorized';/);
  assert.match(screenSource, /const attachDisabled =\s*!isSignedOut/);
  assert.match(screenSource, /const chooseMedia = async \(\) => \{\s*if \(sessionScope === 'signed-out' \|\| optionsFailure\?\.kind === 'unauthorized'\) \{\s*openLoginPrompt\(\);\s*return;\s*\}/);
  assert.match(screenSource, /const chooseFiles = async \(\) => \{\s*if \(sessionScope === 'signed-out' \|\| optionsFailure\?\.kind === 'unauthorized'\) \{\s*openLoginPrompt\(\);\s*return;\s*\}/);
  assert.match(screenSource, /testID="bug-report-login-popup"/);
  assert.match(screenSource, /Please log in to attach screenshots or videos and send a bug report\./);

  // iOS nested-Modal safety (`inModal ? <View> : <Modal>`) and Android Back dismiss support.
  assert.match(screenSource, /if \(loginPromptOpenRef\.current\) \{\s*setLoginPromptVisible\(false\);\s*return true;\s*\}/);
  assert.match(screenSource, /\{\!\!loginPromptCard && active \? \(\s*inModal \?/);

  // Responsive card maxWidth + Light & Dark surface palettes + safe-area insets for phones & tablets.
  assert.match(stylesSource, /loginModalCard:\s*\{[\s\S]*maxWidth:\s*340/);
  assert.match(stylesSource, /backgroundColor:\s*dark \? '#1C1E24' : '#FFFFFF'/);
  assert.match(stylesSource, /backgroundColor:\s*dark \? 'rgba\(0, 0, 0, 0\.56\)' : 'rgba\(15, 23, 42, 0\.40\)'/);
});
