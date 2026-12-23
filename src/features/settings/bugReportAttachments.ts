// =============================================================================
// FILE: src/features/settings/bugReportAttachments.ts
//
// WHAT THIS FILE DOES (in simple words):
// Validates, converts, normalizes, and cleans up files that a user attaches to
// a bug report before they are previewed and uploaded across all Android & iOS
// devices.
//
// HOW IT WORKS:
// - Rejects files whose names contain active auth tokens, empty files, or files
//   exceeding the broker's byte limit.
// - Reads the file's leading magic bytes via explicit read-only file handles
//   (`FileMode.ReadOnly`) with `bytes()` / `fetch()` fallbacks so read-only
//   paths, Android `content://` providers, and filenames containing spaces work
//   reliably on every device.
// - Automatically converts HEIC/HEIF and WebP device screenshots into verified
//   PNGs using bounded-memory decoding (`maxWidth: 2048, maxHeight: 2048`).
// - Automatically downscales/compresses oversized (>10 MB) high-DPI phone
//   screenshots to JPEG so they upload cleanly within the 10 MB limit.
// - Deletes any temporary cache files once discarded or uploaded.
// =============================================================================

import { Platform } from 'react-native';
import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import {
  BUG_REPORT_ACCEPTED_MIME_TYPES,
  BUG_REPORT_MAX_ATTACHMENT_MB,
  BugReportError,
  type BugReportAttachment,
  type BugReportOptions,
} from '../../api/bugReports';
import { inspectBugReportFile } from './bugReportAttachmentPolicy';

// Minimal metadata describing a file returned from the photo library or document picker.
type PickedFile = {
  uri: string;
  name: string;
  size?: number;
  mimeType?: string;
  ownedCache?: boolean;
  file?: globalThis.File;
};

const MAX_IMAGE_DECODE_DIMENSION = 2048;

// Detects RIFF....WEBP magic bytes for Android/messaging screenshots that can be
// normalized into standard PNG before upload (never uploaded raw as image/webp).
function isConvertibleWebpHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  return (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  );
}

// Ensures `file://` URIs with raw spaces or special chars (common in OEM screenshot names)
// remain valid URIs for `expo-file-system`'s `new File(uri)` constructor.
function normalizeNativeFileUri(rawUri: string): string {
  if (!rawUri || !rawUri.startsWith('file://')) return rawUri;
  if (!/[\s#?[\]]/.test(rawUri)) return rawUri;
  try {
    return encodeURI(decodeURI(rawUri));
  } catch {
    return rawUri.replace(/ /g, '%20');
  }
}

type NativeFileLike = {
  size: number;
  open: (mode?: any) => { readBytes: (length: number) => Promise<Uint8Array>; close: () => void };
  bytes: () => Promise<Uint8Array>;
  delete: () => void;
};

function createNativeFileSafe(
  FileCtor: (new (uri: string) => NativeFileLike) | undefined,
  uri: string,
): NativeFileLike | undefined {
  if (!FileCtor || Platform.OS === 'web') return undefined;
  try {
    return new FileCtor(normalizeNativeFileUri(uri));
  } catch {
    try {
      return new FileCtor(uri);
    } catch {
      return undefined;
    }
  }
}

// Reads only the leading `maxBytes` slice from a Web or React Native Blob.
// React Native's built-in `Blob` does not implement `.arrayBuffer()`, so we slice to
// just the header bytes and fall back to `FileReader.readAsArrayBuffer` to stay O(1) memory
// and avoid ever base64-encoding an entire multi-MB screenshot/video into JS heap.
async function readBlobHeaderBytes(blob: Blob, maxBytes: number): Promise<Uint8Array> {
  const readLen = blob.size > 0 ? Math.min(blob.size, maxBytes) : maxBytes;
  const slice = typeof blob.slice === 'function' ? blob.slice(0, readLen) : blob;
  try {
    if (typeof (slice as { arrayBuffer?: () => Promise<ArrayBuffer> }).arrayBuffer === 'function') {
      return new Uint8Array(await slice.arrayBuffer());
    }
    if (typeof FileReader !== 'undefined') {
      return await new Promise<Uint8Array>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = reader.result;
          if (result instanceof ArrayBuffer) {
            resolve(new Uint8Array(result));
          } else {
            reject(new Error('FileReader did not return an ArrayBuffer'));
          }
        };
        reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
        reader.readAsArrayBuffer(slice);
      });
    }
    throw new Error('Blob binary reader unavailable');
  } finally {
    if (slice !== blob) {
      try { (slice as { close?: () => void }).close?.(); } catch { /* ignore RN Blob close error */ }
    }
  }
}

// Reads only the leading header bytes needed for magic-byte format detection,
// always using explicit read-only mode (never default ReadWrite) and closing handles
// in `finally`, with safe fallbacks for non-seekable Android content:// providers.
async function readFileHeaderAndSize(
  uri: string,
  nativeFile: NativeFileLike | undefined,
  blob: Blob | undefined,
  hintSize: number | undefined,
  readOnlyMode: unknown,
  maxBytes = 48,
): Promise<{ header: Uint8Array; size: number }> {
  const knownSize = (nativeFile?.size && nativeFile.size > 0 ? nativeFile.size : undefined)
    ?? (blob?.size && blob.size > 0 ? blob.size : undefined)
    ?? (hintSize && hintSize > 0 ? hintSize : undefined);

  if (nativeFile) {
    try {
      const handle = nativeFile.open(readOnlyMode);
      try {
        const readLen = knownSize ? Math.min(knownSize, maxBytes) : maxBytes;
        const header = await handle.readBytes(readLen);
        if (header.length > 0) {
          return { header, size: knownSize ?? header.length };
        }
      } finally {
        try { handle.close(); } catch { /* ignore close error */ }
      }
    } catch {
      // Fall through to stream-based read (needed for non-seekable Android content:// providers).
    }

    try {
      const fullBytes = await nativeFile.bytes();
      if (fullBytes.length > 0) {
        return {
          header: fullBytes.subarray(0, Math.min(fullBytes.length, maxBytes)),
          size: knownSize ?? fullBytes.length,
        };
      }
    } catch {
      // Fall through to fetch() fallback below.
    }
  }

  if (blob) {
    const header = await readBlobHeaderBytes(blob, maxBytes);
    return { header, size: blob.size };
  }

  // Last-resort universal fallback via RN networking/Blob + FileReader for unusual content:// URIs.
  const fetchedBlob = await (await fetch(uri)).blob();
  try {
    const header = await readBlobHeaderBytes(fetchedBlob, maxBytes);
    const resolvedSize = (fetchedBlob.size && fetchedBlob.size > 0 ? fetchedBlob.size : undefined)
      ?? knownSize
      ?? header.length;
    return { header, size: resolvedSize };
  } finally {
    try { (fetchedBlob as { close?: () => void }).close?.(); } catch { /* ignore RN Blob close error */ }
  }
}

function isModuleUnavailableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /cannot find native module|unavailability|not available|ExpoImageManipulator/i.test(message);
}

// Validates, optionally converts (HEIC/WebP -> PNG) or compresses (>10 MB screenshots -> JPEG),
// and verifies a selected attachment across all Android & iOS devices.
export async function prepareBugReportAttachment(asset: PickedFile, options: BugReportOptions): Promise<BugReportAttachment> {
  // Load optional native capabilities only after a file has been selected.
  // Missing modules must not prevent app startup or a text-only bug report.
  let FileCtor: (new (uri: string) => NativeFileLike) | undefined;
  let readOnlyMode: unknown = 'r';
  if (Platform.OS !== 'web') {
    try {
      const fsMod = await import('expo-file-system');
      FileCtor = fsMod.File as unknown as new (uri: string) => NativeFileLike;
      readOnlyMode = (fsMod as { FileMode?: { ReadOnly?: unknown } }).FileMode?.ReadOnly ?? 'r';
    } catch {
      FileCtor = undefined;
    }
  }

  // Step 1: Reject filenames containing active session tokens and inspect file header + size.
  const selectionSession = captureActiveBrokerSession();
  const selectionSecrets = [selectionSession?.credentials.accessToken ?? '', selectionSession?.credentials.refreshToken ?? ''];
  if (selectionSecrets.some((secret) => secret && asset.name.includes(secret))) {
    throw new BugReportError('validation', 'This filename contains sensitive session information. Choose another file.');
  }

  let uri = asset.uri;
  let name = asset.name;
  let ownedCache = Boolean(asset.ownedCache && Platform.OS !== 'web');
  let nativeFile = createNativeFileSafe(FileCtor, uri);
  let blob: Blob | undefined = Platform.OS === 'web' ? asset.file ?? await (await fetch(uri)).blob() : undefined;

  const initial = await readFileHeaderAndSize(uri, nativeFile, blob, asset.size, readOnlyMode, 48);
  let size = initial.size;
  if (!size) {
    if (ownedCache) {
      try { nativeFile?.delete(); } catch { /* ignore cleanup failure */ }
    }
    throw new BugReportError('validation', 'Empty or unreadable attachments cannot be uploaded.');
  }

  // Step 2: Detect actual file format from leading magic bytes.
  let mimeType = inspectBugReportFile(initial.header);
  const needsWebpConversion = !mimeType && isConvertibleWebpHeader(initial.header);
  const isImage = Boolean(mimeType?.startsWith('image/')) || needsWebpConversion;

  // Reject oversized non-image files (MP4/PDF) immediately before doing any further work.
  if (!isImage && size > options.maxFileBytes) {
    if (ownedCache) {
      try { nativeFile?.delete(); } catch { /* ignore cleanup failure */ }
    }
    throw new BugReportError('validation', `This file exceeds the ${BUG_REPORT_MAX_ATTACHMENT_MB} MB attachment limit.`);
  }

  let imageTools: typeof import('expo-image-manipulator') | undefined;
  if (isImage) {
    try {
      imageTools = await import('expo-image-manipulator');
    } catch {
      imageTools = undefined;
    }
  }

  // Helper to re-encode an image into a clean cache copy using bounded-memory decode.
  const transcodeImage = async (
    sourceUri: string,
    format: 'png' | 'jpeg',
    maxDim: number,
    compress?: number,
  ): Promise<{ uri: string; size: number; header: Uint8Array; file: NativeFileLike | undefined; blob: Blob | undefined }> => {
    if (!imageTools) {
      throw new Error('ExpoImageManipulator unavailable');
    }
    const saveFormat = format === 'png' ? imageTools.SaveFormat.PNG : imageTools.SaveFormat.JPEG;
    const context = imageTools.ImageManipulator.manipulate(sourceUri, {
      maxWidth: maxDim,
      maxHeight: maxDim,
    });
    let image: Awaited<ReturnType<typeof context.renderAsync>> | undefined;
    let convertedUri: string;
    try {
      image = await context.renderAsync();
      const converted = await image.saveAsync(
        compress !== undefined ? { format: saveFormat, compress } : { format: saveFormat },
      );
      convertedUri = converted.uri;
    } finally {
      try { image?.release(); } catch { /* ignore release failure */ }
      try { context.release(); } catch { /* ignore release failure */ }
    }

    const nextNativeFile = createNativeFileSafe(FileCtor, convertedUri);
    const nextBlob = Platform.OS === 'web' ? await (await fetch(convertedUri)).blob() : undefined;
    const inspected = await readFileHeaderAndSize(convertedUri, nextNativeFile, nextBlob, undefined, readOnlyMode, 48);
    if (!inspected.size) throw new Error('Conversion produced an empty file');
    return {
      uri: convertedUri,
      size: inspected.size,
      header: inspected.header,
      file: nextNativeFile,
      blob: nextBlob,
    };
  };

  // Step 3: Convert HEIC/HEIF or WebP screenshots into verified PNG (or JPEG if >10 MB).
  if (mimeType === 'image/heic' || needsWebpConversion) {
    const previousFile = ownedCache ? nativeFile : undefined;
    try {
      const converted = await transcodeImage(uri, 'png', MAX_IMAGE_DECODE_DIMENSION);
      if (previousFile) {
        try { previousFile.delete(); } catch { /* ignore cleanup failure */ }
      }
      uri = converted.uri;
      name = name.replace(/\.[^.]+$/, '') + '.png';
      nativeFile = converted.file;
      blob = converted.blob;
      size = converted.size;
      ownedCache = Platform.OS !== 'web';
      mimeType = inspectBugReportFile(converted.header);
      if (mimeType !== 'image/png') throw new Error('Conversion failed');
    } catch {
      if (ownedCache) {
        try { nativeFile?.delete(); } catch { /* ignore cleanup failure */ }
      }
      throw new BugReportError(
        'validation',
        needsWebpConversion
          ? 'This image could not be converted. Choose a PNG or JPG screenshot, or send the report without it.'
          : 'This HEIC image could not be converted. Choose a PNG or JPG, or send the report without it.',
      );
    }
  }

  // Step 3b: Automatically downscale/compress oversized (>10 MB) high-DPI phone screenshots so they fit cleanly.
  if ((mimeType === 'image/png' || mimeType === 'image/jpeg') && size > options.maxFileBytes) {
    const previousFile = ownedCache ? nativeFile : undefined;
    try {
      let compressed = await transcodeImage(uri, 'jpeg', MAX_IMAGE_DECODE_DIMENSION, 0.85);
      if (compressed.size > options.maxFileBytes) {
        try { compressed.file?.delete(); } catch { /* ignore cleanup failure */ }
        compressed = await transcodeImage(uri, 'jpeg', 1600, 0.7);
      }
      if (previousFile) {
        try { previousFile.delete(); } catch { /* ignore cleanup failure */ }
      }
      uri = compressed.uri;
      name = name.replace(/\.[^.]+$/, '') + '.jpg';
      nativeFile = compressed.file;
      blob = compressed.blob;
      size = compressed.size;
      ownedCache = Platform.OS !== 'web';
      mimeType = inspectBugReportFile(compressed.header);
    } catch {
      if (ownedCache) {
        try { nativeFile?.delete(); } catch { /* ignore cleanup failure */ }
      }
      throw new BugReportError('validation', `This file exceeds the ${BUG_REPORT_MAX_ATTACHMENT_MB} MB attachment limit.`);
    }
  }

  // Step 4: Decode PNG/JPEG images with bounded resolution to prove integrity without OOM on low-RAM phones.
  if ((mimeType === 'image/png' || mimeType === 'image/jpeg') && imageTools) {
    try {
      const decoder = imageTools.ImageManipulator.manipulate(uri, {
        maxWidth: MAX_IMAGE_DECODE_DIMENSION,
        maxHeight: MAX_IMAGE_DECODE_DIMENSION,
      });
      let image: Awaited<ReturnType<typeof decoder.renderAsync>> | undefined;
      try {
        image = await decoder.renderAsync();
      } finally {
        try { image?.release(); } catch { /* ignore release failure */ }
        try { decoder.release(); } catch { /* ignore release failure */ }
      }
    } catch (error) {
      // Do not falsely reject a valid magic-byte-verified screenshot if an older binary lacks ImageManipulator.
      if (!isModuleUnavailableError(error)) {
        if (ownedCache) {
          try { nativeFile?.delete(); } catch { /* ignore cleanup failure */ }
        }
        throw new BugReportError('validation', 'This image could not be decoded. Choose another image.');
      }
    }
  }

  // Step 5: Re-verify final MIME type (PNG, JPG, MP4, PDF only) and byte size.
  if (!mimeType || !(BUG_REPORT_ACCEPTED_MIME_TYPES as readonly string[]).includes(mimeType)) {
    if (ownedCache) {
      try { nativeFile?.delete(); } catch { /* ignore cleanup failure */ }
    }
    throw new BugReportError('validation', 'Choose a valid PNG, JPG, MP4, or PDF file.');
  }
  const finalSize = (nativeFile?.size && nativeFile.size > 0 ? nativeFile.size : undefined) ?? blob?.size ?? size;
  if (!finalSize || finalSize > options.maxFileBytes) {
    if (ownedCache) {
      try { nativeFile?.delete(); } catch { /* ignore cleanup failure */ }
    }
    throw new BugReportError('validation', `The prepared file exceeds the ${BUG_REPORT_MAX_ATTACHMENT_MB} MB attachment limit.`);
  }

  return { uri, name, mimeType, size: finalSize, contentVerified: true, reviewed: false, blob, ownedCache };
}

// Deletes any temporary app-cache `file://` copy created by prepareBugReportAttachment once removed or uploaded.
export function releaseBugReportAttachment(file: BugReportAttachment) {
  if (file.ownedCache && Platform.OS !== 'web' && typeof file.uri === 'string' && file.uri.startsWith('file://')) {
    void import('expo-file-system').then(({ File }) => {
      try { new File(normalizeNativeFileUri(file.uri)).delete(); } catch { /* Cache may already have been cleared by the OS. */ }
    }).catch(() => { /* Older binaries may not contain this native capability. */ });
  }
}
