// =============================================================================
// FILE: src/features/settings/bugReportFilePicker.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides cross-device pickers for Bug Report attachments:
// 1. `pickBugReportMedia`: opens the native Photos / Screenshots gallery via
//    `expo-image-picker` (Android System Photo Picker with automatic `legacy`
//    fallback for older/OEM ROMs; iOS `PHPickerViewController` with compatible
//    asset representation) — requiring zero storage permissions on modern OS
//    versions and working on every Android & iOS device.
// 2. `pickBugReportFiles`: opens the OS Files/Document picker via
//    `expo-document-picker` for PDFs and files stored in Downloads / iCloud /
//    Drive, with a safe Android fallback if an OEM document provider rejects
//    specific MIME arrays.
// 3. `consumePendingBugReportMedia`: recovers picked screenshots on low-RAM
//    Android devices if the OS killed MainActivity while the gallery was open.
// =============================================================================

import type { DocumentPickerOptions, DocumentPickerResult } from 'expo-document-picker';
import type { ImagePickerAsset, ImagePickerOptions, ImagePickerResult } from 'expo-image-picker';

// Reads `Platform.OS` lazily so pure-Node unit tests can import this module without a RN runtime.
function getPlatformOs(): string | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: string } } | undefined;
    return rn?.Platform?.OS;
  } catch {
    return undefined;
  }
}

// Minimal contract for the native document picker (allows unit tests to inject a mock loader).
type Picker = { getDocumentAsync: (options: DocumentPickerOptions) => Promise<DocumentPickerResult> };

// Minimal contract for the native photo/video library picker (allows unit tests to inject a mock loader).
type MediaPicker = {
  launchImageLibraryAsync: (options?: ImagePickerOptions) => Promise<ImagePickerResult>;
  getPendingResultAsync?: () => Promise<ImagePickerResult | { code: string; message: string } | null>;
};

export type PickedBugReportAsset = {
  uri: string;
  name: string;
  size?: number;
  mimeType?: string;
  ownedCache?: boolean;
  file?: globalThis.File;
};

export type PickedBugReportMediaResult =
  | { canceled: true; assets: null }
  | { canceled: false; assets: PickedBugReportAsset[] };

const DOCUMENT_PICKER_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/heic',
  'image/heif',
  'video/mp4',
  'application/pdf',
];

const BROAD_DOCUMENT_PICKER_MIME_TYPES = [
  'image/*',
  'video/*',
  'application/pdf',
];

const isMissingNativeModuleError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : '';
  return /newer installed app|cannot find native module.*(?:ExpoDocumentPicker|ExponentImagePicker|ExpoImagePicker)/i.test(
    message,
  );
};

// Synthesizes a clean fallback filename when Android Photo Picker or iOS limited access omits `fileName`.
function resolveMediaAssetName(asset: ImagePickerAsset, index: number): string {
  const rawName = typeof asset.fileName === 'string' ? asset.fileName.trim() : '';
  if (rawName) return rawName;

  const uriTail = typeof asset.uri === 'string' ? asset.uri.split('/').pop()?.split('?')[0]?.trim() : '';
  if (uriTail && /\.[a-z0-9]{2,5}$/i.test(uriTail)) {
    try {
      return decodeURIComponent(uriTail);
    } catch {
      return uriTail;
    }
  }

  const mime = (asset.mimeType ?? '').toLowerCase();
  if (asset.type === 'video' || mime.startsWith('video/')) {
    return `screen-recording-${index + 1}.mp4`;
  }
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return `screenshot-${index + 1}.jpg`;
  }
  return `screenshot-${index + 1}.png`;
}

function normalizeImagePickerResult(result: ImagePickerResult, platformOs = getPlatformOs()): PickedBugReportMediaResult {
  if (result.canceled || !Array.isArray(result.assets) || result.assets.length === 0) {
    return { canceled: true, assets: null };
  }

  return {
    canceled: false,
    assets: result.assets.map((asset, index) => ({
      uri: asset.uri,
      name: resolveMediaAssetName(asset, index),
      size: typeof asset.fileSize === 'number' && Number.isFinite(asset.fileSize) && asset.fileSize > 0
        ? asset.fileSize
        : undefined,
      mimeType: typeof asset.mimeType === 'string' && asset.mimeType ? asset.mimeType : undefined,
      // Only treat local app-cache `file://` copies as removable cache; never delete `content://` URIs.
      ownedCache: platformOs !== 'web' && typeof asset.uri === 'string' && asset.uri.startsWith('file://'),
      file: asset.file,
    })),
  };
}

// Opens the native Photos / Screenshots gallery (zero permissions on Android 11+ & iOS 14+).
// On older/OEM Android ROMs where Android Photo Picker throws, automatically falls back to `legacy: true`.
export function pickBugReportMedia(
  options: { remainingSlots?: number; platformOs?: string } = {},
  loadMediaPicker: () => MediaPicker = () => require('expo-image-picker'),
): Promise<PickedBugReportMediaResult> {
  const picker = loadMediaPicker();
  const platformOs = options.platformOs ?? getPlatformOs();
  const limit = Math.max(1, Math.min(5, Math.trunc(options.remainingSlots ?? 5)));
  const baseOptions: ImagePickerOptions = {
    mediaTypes: ['images', 'videos'],
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
    allowsEditing: false,
    quality: 1,
    exif: false,
    base64: false,
    // On iOS PHPicker:
    // - `compatible` requests compatible representations (cleanly handles HEIC/ProRAW).
    // - `shouldDownloadFromNetwork: true` downloads screenshots/videos stored in iCloud Photos
    //   ("Optimize iPhone Storage").
    // - `videoExportPreset: 2` (VideoExportPreset.MediumQuality) transcodes iOS `.mov` screen
    //   recordings into standard H.264 `.mp4` within the 10 MB limit.
    preferredAssetRepresentationMode: 'compatible' as ImagePickerOptions['preferredAssetRepresentationMode'],
    shouldDownloadFromNetwork: true,
    videoExportPreset: 2 as ImagePickerOptions['videoExportPreset'],
    legacy: false,
  };

  // Launch synchronously in the tap call stack before any await so web/native user activation is preserved.
  const initialPromise = picker.launchImageLibraryAsync(baseOptions);

  return initialPromise.then(
    (res) => normalizeImagePickerResult(res, platformOs),
    (error: unknown) => {
      if (platformOs !== 'android' || isMissingNativeModuleError(error)) {
        throw error;
      }
      return picker
        .launchImageLibraryAsync({ ...baseOptions, legacy: true })
        .then((res) => normalizeImagePickerResult(res, platformOs));
    },
  );
}

// Recovers selected screenshots if a low-RAM Android device killed MainActivity while the system gallery was open.
export async function consumePendingBugReportMedia(
  loadMediaPicker: () => MediaPicker = () => require('expo-image-picker'),
  platformOs = getPlatformOs(),
): Promise<PickedBugReportAsset[]> {
  if (platformOs !== 'android') return [];
  try {
    const picker = loadMediaPicker();
    if (typeof picker.getPendingResultAsync !== 'function') return [];
    const pending = await picker.getPendingResultAsync();
    if (!pending || !('canceled' in pending)) return [];
    const normalized = normalizeImagePickerResult(pending, platformOs);
    return normalized.canceled ? [] : normalized.assets;
  } catch {
    return [];
  }
}

// Opens the OS file picker restricted to supported PNG/JPG screenshots, MP4 video, and PDF files.
export function pickBugReportFiles(
  loadPicker: () => Picker = () => require('expo-document-picker'),
  platformOs = getPlatformOs(),
): Promise<DocumentPickerResult> {
  // Load only when tapped, but launch before yielding so browsers retain user activation.
  const picker = loadPicker();
  const pending = picker.getDocumentAsync({
    type: DOCUMENT_PICKER_MIME_TYPES,
    multiple: true,
    copyToCacheDirectory: true,
    base64: false,
  });

  if (platformOs !== 'android') {
    return pending;
  }

  // On Android OEM ROMs whose DocumentsUI rejects specific MIME lists (e.g. image/heic), retry with broad wildcards.
  return pending.catch((error: unknown) => {
    if (isMissingNativeModuleError(error)) {
      throw error;
    }
    return picker.getDocumentAsync({
      type: BROAD_DOCUMENT_PICKER_MIME_TYPES,
      multiple: true,
      copyToCacheDirectory: true,
      base64: false,
    });
  });
}

// Translates raw native picker errors into user-friendly guidance (handling missing native modules gracefully).
export function bugReportFilePickerErrorMessage(error: unknown): string {
  if (isMissingNativeModuleError(error)) {
    return 'File selection requires an updated installed app. You can still send this report without attachments.';
  }

  return 'The file picker could not be opened. Please try again.';
}
