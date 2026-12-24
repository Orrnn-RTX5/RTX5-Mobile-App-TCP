// =============================================================================
// FILE: src/features/settings/bugReportDeviceIdentity.ts
//
// WHAT THIS FILE DOES (in simple words):
// Formats the OTA-safe `os` (OS version + device brand/model) and `app_version`
// (live OTA display version + native store build number) context strings sent
// with mobile bug reports so Superadmin immediately displays which phone model
// and live OTA release submitted each report — with zero backend schema changes
// and zero new native dependencies.
//
// NOTE:
// Pure JavaScript helpers only (no top-level React Native / Expo imports) so
// both Metro bundles and pure Node unit tests run cleanly without RN mocks.
// =============================================================================

import { BUG_REPORT_TEXT_BOUNDS, truncateUtf8 } from '../../api/bugReports';

const IGNORED_DEVICE_TOKENS = new Set([
  '',
  'unknown',
  'generic',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
]);

const IGNORED_IOS_SIMULATOR_TOKENS = new Set([
  'x86_64',
  'i386',
  'arm64',
  'simulator',
  'ios',
  'ipados',
]);

// Display-only lookup translating Apple hardware machine identifiers reported by
// native device telemetry into concise human-readable marketing names.
// Unknown/future identifiers automatically fall back to the raw identifier.
const APPLE_MARKETING_MODEL_NAMES: Readonly<Record<string, string>> = {
  // iPhone 8 / X / XR / XS
  'iPhone10,1': 'iPhone 8',
  'iPhone10,4': 'iPhone 8',
  'iPhone10,2': 'iPhone 8 Plus',
  'iPhone10,5': 'iPhone 8 Plus',
  'iPhone10,3': 'iPhone X',
  'iPhone10,6': 'iPhone X',
  'iPhone11,2': 'iPhone XS',
  'iPhone11,4': 'iPhone XS Max',
  'iPhone11,6': 'iPhone XS Max',
  'iPhone11,8': 'iPhone XR',

  // iPhone 11 / SE (2nd gen)
  'iPhone12,1': 'iPhone 11',
  'iPhone12,3': 'iPhone 11 Pro',
  'iPhone12,5': 'iPhone 11 Pro Max',
  'iPhone12,8': 'iPhone SE (2nd gen)',

  // iPhone 12
  'iPhone13,1': 'iPhone 12 mini',
  'iPhone13,2': 'iPhone 12',
  'iPhone13,3': 'iPhone 12 Pro',
  'iPhone13,4': 'iPhone 12 Pro Max',

  // iPhone 13 / SE (3rd gen)
  'iPhone14,2': 'iPhone 13 Pro',
  'iPhone14,3': 'iPhone 13 Pro Max',
  'iPhone14,4': 'iPhone 13 mini',
  'iPhone14,5': 'iPhone 13',
  'iPhone14,6': 'iPhone SE (3rd gen)',

  // iPhone 14
  'iPhone14,7': 'iPhone 14',
  'iPhone14,8': 'iPhone 14 Plus',
  'iPhone15,2': 'iPhone 14 Pro',
  'iPhone15,3': 'iPhone 14 Pro Max',

  // iPhone 15
  'iPhone15,4': 'iPhone 15',
  'iPhone15,5': 'iPhone 15 Plus',
  'iPhone16,1': 'iPhone 15 Pro',
  'iPhone16,2': 'iPhone 15 Pro Max',

  // iPhone 16 / 16e
  'iPhone17,1': 'iPhone 16 Pro',
  'iPhone17,2': 'iPhone 16 Pro Max',
  'iPhone17,3': 'iPhone 16',
  'iPhone17,4': 'iPhone 16 Plus',
  'iPhone17,5': 'iPhone 16e',

  // iPhone 17 / Air / 17e
  'iPhone18,1': 'iPhone 17 Pro',
  'iPhone18,2': 'iPhone 17 Pro Max',
  'iPhone18,3': 'iPhone 17',
  'iPhone18,4': 'iPhone Air',
  'iPhone18,5': 'iPhone 17e',

  // iPad (standard)
  'iPad7,5': 'iPad (6th gen)',
  'iPad7,6': 'iPad (6th gen)',
  'iPad7,11': 'iPad (7th gen)',
  'iPad7,12': 'iPad (7th gen)',
  'iPad11,6': 'iPad (8th gen)',
  'iPad11,7': 'iPad (8th gen)',
  'iPad12,1': 'iPad (9th gen)',
  'iPad12,2': 'iPad (9th gen)',
  'iPad13,18': 'iPad (10th gen)',
  'iPad13,19': 'iPad (10th gen)',
  'iPad15,7': 'iPad (A16)',
  'iPad15,8': 'iPad (A16)',

  // iPad mini
  'iPad11,1': 'iPad mini (5th gen)',
  'iPad11,2': 'iPad mini (5th gen)',
  'iPad14,1': 'iPad mini (6th gen)',
  'iPad14,2': 'iPad mini (6th gen)',
  'iPad16,1': 'iPad mini (A17 Pro)',
  'iPad16,2': 'iPad mini (A17 Pro)',

  // iPad Air
  'iPad11,3': 'iPad Air (3rd gen)',
  'iPad11,4': 'iPad Air (3rd gen)',
  'iPad13,1': 'iPad Air (4th gen)',
  'iPad13,2': 'iPad Air (4th gen)',
  'iPad13,16': 'iPad Air (5th gen)',
  'iPad13,17': 'iPad Air (5th gen)',
  'iPad14,8': 'iPad Air 11-inch (M2)',
  'iPad14,9': 'iPad Air 11-inch (M2)',
  'iPad14,10': 'iPad Air 13-inch (M2)',
  'iPad14,11': 'iPad Air 13-inch (M2)',
  'iPad15,3': 'iPad Air 11-inch (M3)',
  'iPad15,4': 'iPad Air 11-inch (M3)',
  'iPad15,5': 'iPad Air 13-inch (M3)',
  'iPad15,6': 'iPad Air 13-inch (M3)',

  // iPad Pro
  'iPad7,1': 'iPad Pro 12.9-inch (2nd gen)',
  'iPad7,2': 'iPad Pro 12.9-inch (2nd gen)',
  'iPad7,3': 'iPad Pro 10.5-inch',
  'iPad7,4': 'iPad Pro 10.5-inch',
  'iPad8,1': 'iPad Pro 11-inch (1st gen)',
  'iPad8,2': 'iPad Pro 11-inch (1st gen)',
  'iPad8,3': 'iPad Pro 11-inch (1st gen)',
  'iPad8,4': 'iPad Pro 11-inch (1st gen)',
  'iPad8,5': 'iPad Pro 12.9-inch (3rd gen)',
  'iPad8,6': 'iPad Pro 12.9-inch (3rd gen)',
  'iPad8,7': 'iPad Pro 12.9-inch (3rd gen)',
  'iPad8,8': 'iPad Pro 12.9-inch (3rd gen)',
  'iPad8,9': 'iPad Pro 11-inch (2nd gen)',
  'iPad8,10': 'iPad Pro 11-inch (2nd gen)',
  'iPad8,11': 'iPad Pro 12.9-inch (4th gen)',
  'iPad8,12': 'iPad Pro 12.9-inch (4th gen)',
  'iPad13,4': 'iPad Pro 11-inch (3rd gen)',
  'iPad13,5': 'iPad Pro 11-inch (3rd gen)',
  'iPad13,6': 'iPad Pro 11-inch (3rd gen)',
  'iPad13,7': 'iPad Pro 11-inch (3rd gen)',
  'iPad13,8': 'iPad Pro 12.9-inch (5th gen)',
  'iPad13,9': 'iPad Pro 12.9-inch (5th gen)',
  'iPad13,10': 'iPad Pro 12.9-inch (5th gen)',
  'iPad13,11': 'iPad Pro 12.9-inch (5th gen)',
  'iPad14,3': 'iPad Pro 11-inch (4th gen)',
  'iPad14,4': 'iPad Pro 11-inch (4th gen)',
  'iPad14,5': 'iPad Pro 12.9-inch (6th gen)',
  'iPad14,6': 'iPad Pro 12.9-inch (6th gen)',
  'iPad16,3': 'iPad Pro 11-inch (M4)',
  'iPad16,4': 'iPad Pro 11-inch (M4)',
  'iPad16,5': 'iPad Pro 13-inch (M4)',
  'iPad16,6': 'iPad Pro 13-inch (M4)',
};

function cleanDeviceToken(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  if (IGNORED_DEVICE_TOKENS.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

function normalizeBrandCasing(brand: string): string {
  // Capitalize all-lowercase brand tokens (`samsung` -> `Samsung`, `google` -> `Google`)
  // while preserving intentional mixed/uppercase OEM names (`OnePlus`, `OPPO`, `iQOO`).
  if (brand === brand.toLowerCase()) {
    return brand.charAt(0).toUpperCase() + brand.slice(1);
  }
  return brand;
}

function startsWithBrandPrefix(model: string, brand: string): boolean {
  const modelLower = model.toLowerCase();
  const brandLower = brand.toLowerCase();
  if (modelLower === brandLower) return true;
  if (!modelLower.startsWith(brandLower)) return false;
  const nextChar = model.charAt(brand.length);
  return nextChar === '' || /[\s\-_/]/.test(nextChar);
}

/**
 * Translates an Apple hardware identifier (e.g. `iPhone16,1`) into a concise
 * marketing name (`iPhone 15 Pro`), or returns `null` if unknown.
 */
export function resolveAppleMarketingModelName(
  identifier: string | null | undefined,
): string | null {
  const clean = cleanDeviceToken(identifier);
  if (!clean) return null;
  return APPLE_MARKETING_MODEL_NAMES[clean] ?? null;
}

/**
 * Formats an Android brand + model label with clean casing and duplicate-brand
 * suppression (e.g. `samsung` + `SM-S928B` -> `Samsung SM-S928B`;
 * `Redmi` + `Redmi Note 13` -> `Redmi Note 13`).
 */
export function formatAndroidDeviceLabel(input: {
  brand?: string | null;
  manufacturer?: string | null;
  model?: string | null;
}): string | null {
  const rawBrand = cleanDeviceToken(input.brand) ?? cleanDeviceToken(input.manufacturer);
  const model = cleanDeviceToken(input.model);
  if (!rawBrand && !model) return null;
  const brand = rawBrand ? normalizeBrandCasing(rawBrand) : null;
  if (!model) return brand;
  if (!brand) return model;
  if (startsWithBrandPrefix(model, brand)) {
    return model;
  }
  return `${brand} ${model}`;
}

export type FormattedIosDeviceLabel = Readonly<{
  label: string | null;
  isHardwareResolved: boolean;
}>;

/**
 * Formats an iOS hardware identifier (e.g. `iPhone16,1` -> `iPhone 15 Pro (iPhone16,1)`),
 * falling back to raw identifier for future Apple models or to generic idiom (`iPhone`/`iPad`)
 * before native hardware telemetry resolves.
 */
export function formatIosDeviceLabel(input: {
  deviceModel?: string | null;
  interfaceIdiom?: string | null;
}): FormattedIosDeviceLabel {
  const rawModel = cleanDeviceToken(input.deviceModel);
  if (rawModel && !IGNORED_IOS_SIMULATOR_TOKENS.has(rawModel.toLowerCase())) {
    const lower = rawModel.toLowerCase();
    if (lower === 'iphone' || lower === 'ipad' || lower === 'ipod') {
      const normalizedGeneric =
        lower === 'ipad' ? 'iPad' : lower === 'ipod' ? 'iPod' : 'iPhone';
      return { label: normalizedGeneric, isHardwareResolved: false };
    }
    const marketing = resolveAppleMarketingModelName(rawModel);
    if (marketing) {
      return { label: `${marketing} (${rawModel})`, isHardwareResolved: true };
    }
    return { label: rawModel, isHardwareResolved: true };
  }

  const idiom = cleanDeviceToken(input.interfaceIdiom)?.toLowerCase();
  if (idiom === 'pad') return { label: 'iPad', isHardwareResolved: false };
  if (idiom === 'phone') return { label: 'iPhone', isHardwareResolved: false };
  if (idiom === 'tv') return { label: 'Apple TV', isHardwareResolved: false };
  if (idiom === 'vision') return { label: 'Apple Vision', isHardwareResolved: false };
  return { label: null, isHardwareResolved: false };
}

export type BugReportOsFormatInput = Readonly<{
  platformOs: string;
  osVersion?: string | number | null;
  androidBrand?: string | null;
  androidManufacturer?: string | null;
  androidModel?: string | null;
  nativeDeviceBrand?: string | null;
  nativeDeviceModel?: string | null;
  iosInterfaceIdiom?: string | null;
}>;

export type FormattedBugReportOs = Readonly<{
  os?: string;
  needsAsyncHardwareProbe: boolean;
}>;

/**
 * Builds the Superadmin-compatible `os` string (capped at 64 UTF-8 bytes)
 * containing OS version + detected device model for Android and iOS:
 * - Android: `Android 14 · Samsung SM-S928B`
 * - iOS:     `iOS 18.2 · iPhone 15 Pro (iPhone16,1)`
 */
export function formatBugReportOsValue(
  input: BugReportOsFormatInput,
): FormattedBugReportOs {
  const platform = input.platformOs.toLowerCase();
  if (platform === 'web') {
    return { os: undefined, needsAsyncHardwareProbe: false };
  }

  const version = cleanDeviceToken(input.osVersion);
  if (platform === 'android') {
    const base = version ? `Android ${version}` : 'Android';
    const label = formatAndroidDeviceLabel({
      brand: input.androidBrand ?? input.nativeDeviceBrand,
      manufacturer: input.androidManufacturer,
      model: input.androidModel ?? input.nativeDeviceModel,
    });
    const combined = label ? `${base} · ${label}` : base;
    return {
      os: truncateUtf8(combined, BUG_REPORT_TEXT_BOUNDS.os),
      needsAsyncHardwareProbe: label === null,
    };
  }

  if (platform === 'ios') {
    const base = version ? `iOS ${version}` : 'iOS';
    const iosLabel = formatIosDeviceLabel({
      deviceModel: input.nativeDeviceModel,
      interfaceIdiom: input.iosInterfaceIdiom,
    });
    const combined = iosLabel.label ? `${base} · ${iosLabel.label}` : base;
    return {
      os: truncateUtf8(combined, BUG_REPORT_TEXT_BOUNDS.os),
      needsAsyncHardwareProbe: !iosLabel.isHardwareResolved,
    };
  }

  return { os: undefined, needsAsyncHardwareProbe: false };
}

/**
 * Formats the `app_version` context string using the live OTA display version
 * first (falling back to native store version) plus the native build number,
 * e.g. `RTX Mobile 1.58.1 (build 102)` or `RTX Mobile 1.58.1 (build 43)`.
 */
export function formatBugReportAppVersion(input: {
  displayVersion?: string | null;
  nativeVersion?: string | null;
  nativeBuild?: string | number | null;
}): string | undefined {
  const version =
    cleanDeviceToken(input.displayVersion) ?? cleanDeviceToken(input.nativeVersion);
  if (!version) return undefined;
  const build = cleanDeviceToken(input.nativeBuild);
  const raw = `RTX Mobile ${version}${build ? ` (build ${build})` : ''}`;
  return truncateUtf8(raw, BUG_REPORT_TEXT_BOUNDS.app_version);
}
