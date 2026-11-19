// =============================================================================
// FILE: src/features/settings/bugReportFilePicker.ts
//
// WHAT THIS FILE DOES (in simple words):
// Lazily loads `expo-document-picker` when the user taps "Upload files" on the
// Bug Report screen (limiting selection to images and plain-text logs) and
// turns native picker errors into friendly messages if an older app binary does
// not include the document-picker native module.
// =============================================================================

import type { DocumentPickerOptions, DocumentPickerResult } from 'expo-document-picker';

// Minimal contract for the native document picker (allows unit tests to inject a mock loader).
type Picker = { getDocumentAsync: (options: DocumentPickerOptions) => Promise<DocumentPickerResult> };

// Opens the OS file picker restricted to supported image formats and plain-text logs.
export function pickBugReportFiles(loadPicker: () => Picker = () => require('expo-document-picker')): Promise<DocumentPickerResult> {
  // Load only when tapped, but launch before yielding so browsers retain user activation.
  return loadPicker().getDocumentAsync({
    type: ['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif', 'text/plain'],
    multiple: true,
    copyToCacheDirectory: true,
    base64: false,
  });
}

// Translates raw native picker errors into user-friendly guidance (handling missing native modules gracefully).
export function bugReportFilePickerErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (/newer installed app|cannot find native module.*ExpoDocumentPicker/i.test(message)) {
    return 'File selection requires an updated installed app. You can still send this report without attachments.';
  }

  return 'The file picker could not be opened. Please try again.';
}
