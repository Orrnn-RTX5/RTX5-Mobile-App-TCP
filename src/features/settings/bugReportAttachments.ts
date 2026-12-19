// =============================================================================
// FILE: src/features/settings/bugReportAttachments.ts
//
// WHAT THIS FILE DOES (in simple words):
// Validates, converts, sanitizes, and cleans up files that a user attaches to
// a bug report before they are previewed and uploaded.
//
// HOW IT WORKS:
// - Rejects files whose names contain active auth tokens, empty files, or files
//   exceeding the broker's byte limit.
// - Reads the file's leading magic bytes (not just its file extension) to verify
//   it is a real PNG, JPEG, WebP, HEIC image, or plain-text log.
// - Automatically converts iOS HEIC photos to PNG and decodes images to prove
//   they are not corrupted.
// - Scrubs access/refresh tokens out of plain-text logs before saving a safe
//   preview copy in the app's cache folder; `releaseBugReportAttachment` deletes
//   those temporary cache files once discarded or uploaded.
// =============================================================================

import { Platform } from 'react-native';
import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import { BugReportError, type BugReportAttachment, type BugReportOptions } from '../../api/bugReports';
import { inspectBugReportFile, isPlainTextBytes, scrubBugReportLog } from './bugReportAttachmentPolicy';

// Minimal metadata describing a file returned from the document picker.
type PickedFile = { uri: string; name: string; file?: globalThis.File };

// Reads only the leading header bytes needed for magic-byte format detection,
// always closing native file handles in `finally` without loading full files into RAM.
async function readFileHeaderBytes(
  nativeFile: { open: () => { readBytes: (length: number) => Promise<Uint8Array>; close: () => void }; size: number } | undefined,
  blob: Blob | undefined,
  size: number,
  maxBytes = 48,
): Promise<Uint8Array> {
  const byteCount = Math.min(size, maxBytes);
  if (nativeFile) {
    const handle = nativeFile.open();
    try {
      return await handle.readBytes(byteCount);
    } finally {
      handle.close();
    }
  }
  return new Uint8Array(await blob!.slice(0, byteCount).arrayBuffer());
}

// Validates, optionally converts (HEIC -> PNG) or scrubs (plain-text log), and verifies a selected attachment.
export async function prepareBugReportAttachment(asset: PickedFile, options: BugReportOptions): Promise<BugReportAttachment> {
  // Load optional native capabilities only after a file has been selected.
  // Missing modules must not prevent app startup or a text-only bug report.
  const { File, Paths } = await import('expo-file-system');

  // Step 1: Reject filenames containing active session tokens and check non-empty / max-size constraints.
  const selectionSession = captureActiveBrokerSession();
  const selectionSecrets = [selectionSession?.credentials.accessToken ?? '', selectionSession?.credentials.refreshToken ?? ''];
  if (selectionSecrets.some((secret) => secret && asset.name.includes(secret))) throw new BugReportError('validation', 'This filename contains sensitive session information. Choose another file.');
  let uri = asset.uri; let name = asset.name;
  let nativeFile = Platform.OS === 'web' ? undefined : new File(uri);
  let blob: Blob | undefined = Platform.OS === 'web' ? asset.file ?? await (await fetch(uri)).blob() : undefined;
  const size = nativeFile?.size ?? blob!.size;
  if (!size) throw new BugReportError('validation', 'Empty or unreadable attachments cannot be uploaded.');
  if (size > options.maxFileBytes) throw new BugReportError('validation', 'This file exceeds the broker attachment size limit.');

  // Step 2: Read only the first 48 bytes to detect the actual image file format from magic bytes.
  const header = await readFileHeaderBytes(nativeFile, blob, size, 48);

  let mimeType = inspectBugReportFile(header);
  const imageTools = mimeType?.startsWith('image/') ? await import('expo-image-manipulator') : undefined;
  let ownedCache = false;

  // Step 3: Convert iOS HEIC photos into standard PNG files stored in a temporary cache copy.
  if (mimeType === 'image/heic') {
    try {
      const context = imageTools!.ImageManipulator.manipulate(uri);
      let image: Awaited<ReturnType<typeof context.renderAsync>> | undefined;
      let convertedUri: string;
      try {
        image = await context.renderAsync();
        const converted = await image.saveAsync({ format: imageTools!.SaveFormat.PNG });
        convertedUri = converted.uri;
      } finally {
        try { image?.release(); } catch { /* ignore release failure */ }
        try { context.release(); } catch { /* ignore release failure */ }
      }
      uri = convertedUri;
      name = name.replace(/\.[^.]+$/, '') + '.png';
      nativeFile = Platform.OS === 'web' ? undefined : new File(uri);
      blob = Platform.OS === 'web' ? await (await fetch(uri)).blob() : undefined;
      ownedCache = Platform.OS !== 'web';
      const convertedSize = nativeFile?.size ?? blob?.size ?? 0;
      if (!convertedSize) throw new Error('Conversion produced an empty file');
      // Read only the 48-byte PNG header via handle + try/finally instead of loading the full image buffer into RAM.
      const convertedHeader = await readFileHeaderBytes(nativeFile, blob, convertedSize, 48);
      mimeType = inspectBugReportFile(convertedHeader);
      if (mimeType !== 'image/png') throw new Error('Conversion failed');
    } catch {
      if (ownedCache) {
        try { nativeFile?.delete(); } catch { /* ignore cleanup failure */ }
      }
      throw new BugReportError('validation', 'This HEIC image could not be converted. Choose a PNG or JPEG, or send the report without it.');
    }
  }

  // Step 4: Decode standard images (PNG/JPEG/WebP) to guarantee they are intact and readable.
  let textPreview: string | undefined;
  if (mimeType?.startsWith('image/') && mimeType !== 'image/heic') {
    // Decode with the platform image library; magic bytes alone cannot prove an image is valid.
    try {
      const decoder = imageTools!.ImageManipulator.manipulate(uri);
      let image: Awaited<ReturnType<typeof decoder.renderAsync>> | undefined;
      try {
        image = await decoder.renderAsync();
      } finally {
        try { image?.release(); } catch { /* ignore release failure */ }
        try { decoder.release(); } catch { /* ignore release failure */ }
      }
    } catch {
      if (ownedCache) {
        try { nativeFile?.delete(); } catch { /* ignore cleanup failure */ }
      }
      throw new BugReportError('validation', 'This image could not be decoded. Choose another image.');
    }
  }

  // Step 5: If not a recognized image, require strict UTF-8 plain text and scrub secrets into a clean cache file.
  if (!mimeType) {
    let rawText: string;
    let bytes: Uint8Array | undefined;
    try {
      if (nativeFile) {
        const handle = nativeFile.open();
        try {
          bytes = await handle.readBytes(size);
        } finally {
          handle.close();
        }
      } else {
        bytes = new Uint8Array(await blob!.arrayBuffer());
      }
      if (!isPlainTextBytes(bytes)) {
        throw new BugReportError('validation', 'The selected file is not a supported plain-text log.');
      }
      rawText = typeof TextDecoder !== 'undefined'
        ? new TextDecoder('utf-8').decode(bytes)
        : (nativeFile ? await nativeFile.text() : await blob!.text());
    } finally {
      bytes = undefined;
    }
    const capture = captureActiveBrokerSession();
    textPreview = scrubBugReportLog(rawText, [...selectionSecrets, capture?.credentials.accessToken ?? '', capture?.credentials.refreshToken ?? '']);
    mimeType = 'text/plain';
    if (Platform.OS === 'web') blob = new Blob([textPreview], { type: mimeType });
    else {
      nativeFile = new File(Paths.cache, `bug-report-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
      nativeFile.create(); nativeFile.write(textPreview); uri = nativeFile.uri; ownedCache = true;
    }
  }

  // Step 6: Re-verify final MIME type and byte size (especially after HEIC-to-PNG conversion or scrubbing).
  if (!mimeType || !['image/png', 'image/jpeg', 'image/webp', 'text/plain'].includes(mimeType)) throw new BugReportError('validation', 'Choose a valid PNG, JPEG, WebP or plain-text file.');
  const finalSize = nativeFile?.size ?? blob!.size;
  if (!finalSize || finalSize > options.maxFileBytes) {
    if (ownedCache) nativeFile?.delete();
    throw new BugReportError('validation', 'The prepared file exceeds the broker attachment size limit.');
  }

  return { uri, name, mimeType, size: finalSize, contentVerified: true, reviewed: false, textPreview, blob, ownedCache };
}

// Deletes any temporary cache file created by prepareBugReportAttachment once it is removed or uploaded.
export function releaseBugReportAttachment(file: BugReportAttachment) {
  if (file.ownedCache && Platform.OS !== 'web') {
    void import('expo-file-system').then(({ File }) => {
      try { new File(file.uri).delete(); } catch { /* Cache may already have been cleared by the OS. */ }
    }).catch(() => { /* Older binaries may not contain this native capability. */ });
  }
}
