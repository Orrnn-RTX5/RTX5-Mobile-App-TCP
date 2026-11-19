// =============================================================================
// FILE: src/features/settings/nativeFeaturesUnavailable.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides safe stub replacements for optional native Expo modules (file
// picker, image picker, clipboard, accelerometer, file system, and image
// resizer) when an over-the-air JavaScript update runs on an older native
// binary that does not have those native modules compiled in.
//
// HOW IT WORKS:
// Instead of crashing at import time on older installed builds, the bundle
// aliases missing native modules to these stubs. Safe queries (like checking
// accelerometer availability) return false, while active actions throw a clear
// user-friendly message explaining that a newer app install is required.
// =============================================================================

/** OTA fallback for capabilities absent from the installed native binary.
 * The release assembler maps optional native imports here on legacy runtimes.
 * Normal native builds keep the real Expo packages and their full features.
 */
// Shared helper that throws a friendly upgrade message whenever an unsupported native API is invoked.
const unavailable = (): never => {
  throw new Error('This feature needs a newer installed app. You can still send a report without attachments.');
};

// Minimal structural types matching the real Expo picker packages so TypeScript compiles cleanly.
type Asset = { uri: string; name: string; fileName?: string; file?: globalThis.File };

type PickerResult = { canceled: boolean; assets: Asset[] };

export type DocumentPickerOptions = {
  type?: string | string[];
  copyToCacheDirectory?: boolean;
  multiple?: boolean;
  base64?: boolean;
};

export type DocumentPickerResult =
  | { canceled: false; assets: (Asset & { lastModified: number; size?: number; mimeType?: string; base64?: string })[]; output?: FileList }
  | { canceled: true; assets: null; output?: null };

// Stubbed document picker, image library picker, and clipboard write functions.
export async function getDocumentAsync(_options?: DocumentPickerOptions): Promise<DocumentPickerResult> { return unavailable(); }

export async function launchImageLibraryAsync(_options?: unknown): Promise<PickerResult> { return unavailable(); }

export async function setStringAsync(_text: string): Promise<boolean> { return unavailable(); }

// No-op accelerometer stub that safely reports unavailable so shake-to-report stays disabled without crashing.
export const Accelerometer = {
  isAvailableAsync: async () => false,
  setUpdateInterval: (_interval: number) => {},
  addListener: (_listener: (sample: { x: number; y: number; z: number }) => void) => ({ remove: () => {} }),
};

// Stubbed cache directory paths and File handle class matching expo-file-system's next API.
export const Paths = { cache: '' };

export class File {
  readonly size = 0;
  readonly uri = '';
  constructor(..._paths: string[]) { unavailable(); }
  open(): { readBytes: (length: number) => Uint8Array; close: () => void } { return unavailable(); }
  async bytes(): Promise<Uint8Array> { return unavailable(); }
  async text(): Promise<string> { return unavailable(); }
  create(): void { unavailable(); }
  write(_text: string): void { unavailable(); }
  delete(): void { unavailable(); }
}

// Stubbed image manipulation format constant and manipulator entry point.
export const SaveFormat = { PNG: 'png' };

export const ImageManipulator = {
  manipulate: (_uri: string): {
    renderAsync: () => Promise<{ saveAsync: (options: { format: string }) => Promise<{ uri: string }>; release: () => void }>;
    release: () => void;
  } => unavailable(),
};
