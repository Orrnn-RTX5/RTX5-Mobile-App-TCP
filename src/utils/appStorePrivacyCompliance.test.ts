// ============================================================================
// FILE: src/utils/appStorePrivacyCompliance.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Static source-code contract test that verifies Apple App Store and Google
//   Play privacy/review compliance across the codebase:
//   1. Demo registration starts with `termsAccepted = false` and opens legal
//      documents externally via `Linking.openURL`.
//   2. `app.json`, `package.json`, and `SettingsScreen.tsx` do not request
//      unused protected permissions (camera, microphone, photo library,
//      location, contacts, or QR scanner).
//   3. The About screen exposes Privacy Policy and Account Deletion flows.
//   4. `legalLinks.ts` and `LegalDocumentScreen.tsx` validate `http(s)://` URLs
//      and keep scroll/tap handling responsive.
//   Note: This is a pure Node test file and does not directly render UI.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper to read any repository file as UTF-8 text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Verify that demo account registration requires explicit user opt-in to legal terms and links to Terms & Privacy URLs.
test('demo registration requires explicit legal acceptance and opens legal documents', () => {
  const source = readSource('app/register.tsx');

  // Terms checkbox must start unchecked (`false`) and never pre-checked (`true`).
  assert.match(source, /const \[termsAccepted, setTermsAccepted\] = useState\(false\)/);
  assert.doesNotMatch(source, /const \[termsAccepted, setTermsAccepted\] = useState\(true\)/);

  // Demo status, demo groups, and broker server queries must defer until after first paint.
  assert.match(source, /const registerDataActive = useDeferredActiveFlag\(\s*isScreenFocused && firstPaintReady,\s*REGISTER_ROUTE_DATA_DELAY_MS,\s*\)/);
  assert.match(source, /useOrrnnDemoStatus\(registerDataActive\)/);
  assert.match(source, /useOrrnnDemoGroups\(registerDataActive && isDemoServiceReady\)/);
  assert.match(source, /useBrokerServers\(registerDataActive\)/);

  // Submission and external legal links must be wired to Terms & Conditions and Privacy Policy URLs.
  assert.match(source, /if \(!termsAccepted\)/);
  assert.match(source, /getConfiguredTermsUrl\(\)/);
  assert.match(source, /'https:\/\/rtx5\.orrnn\.com\/terms-conditions'/);
  assert.match(source, /Linking\.openURL\(termsConditionsUrl\)/);
  assert.match(source, /onPress=\{handleOpenTermsAndConditions\}/);
  assert.match(source, /getConfiguredPrivacyPolicyUrl\(\)/);
  assert.match(source, /'https:\/\/rtx5\.orrnn\.com\/privacy-policy'/);
  assert.match(source, /Linking\.openURL\(privacyPolicyUrl\)/);
  assert.match(source, /onPress=\{handleOpenPrivacyPolicy\}/);
  assert.doesNotMatch(source, /document: 'terms'/);
  assert.doesNotMatch(source, /document: 'privacy'/);

  // Register button disabled state must depend on `isLoading || !termsAccepted`.
  assert.match(source, /const demoStatusUnavailableMessage =[\s\S]*demoStatusError\?\.message/);
  assert.match(source, /const demoGroupsUnavailableMessage =[\s\S]*demoGroupsError\?\.message/);
  assert.match(source, /const isRegisterButtonDisabled = isLoading \|\| !termsAccepted/);
  assert.match(source, /disabled=\{isRegisterButtonDisabled\}/);
  assert.doesNotMatch(source, /disabled=\{isLoading \|\| !canSubmitDemoAccount \|\| !termsAccepted\}/);
});

// Verify that manifests and Settings do not declare unused hardware/privacy permissions (camera, mic, photos, location, contacts).
test('protected-resource declarations stay minimized for App Review', () => {
  const appConfig = readSource('app.json');
  const packageManifest = readSource('package.json');
  const packageLock = readSource('package-lock.json');
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');

  assert.doesNotMatch(appConfig, /android\.permission\.CAMERA|expo-camera|NSCameraUsageDescription/);
  assert.doesNotMatch(packageManifest, /expo-camera/);
  assert.doesNotMatch(packageLock, /node_modules\/expo-camera|"expo-camera"/);
  assert.doesNotMatch(appConfig, /RECORD_AUDIO|NSMicrophoneUsageDescription/);
  assert.doesNotMatch(appConfig, /NSPhotoLibraryUsageDescription|NSLocationWhenInUseUsageDescription|NSContactsUsageDescription/);
  assert.doesNotMatch(settingsSource, /QRScannerModal|QR Scanner|showScanner|setShowScanner|qr-scanner/);
});

// Verify that the About screen provides both Privacy Policy and Account Deletion actions required by App Store Review.
test('about exposes privacy policy and account deletion from the app', () => {
  const aboutViewModelSource = readSource('src/features/settings/aboutViewModel.ts');
  const aboutScreenSource = readSource('src/features/settings/AboutScreen.tsx');
  const accountDeletionRouteSource = readSource('app/settings/account-deletion.tsx');
  const layoutSource = readSource('app/_layout.tsx');

  assert.match(aboutViewModelSource, /id: 'privacy-policy'/);
  assert.match(aboutViewModelSource, /id: 'account-deletion'/);
  assert.match(aboutScreenSource, /case 'privacy-policy':/);
  assert.match(aboutScreenSource, /handleOpenPrivacyPolicy\(\)/);
  assert.match(aboutScreenSource, /resolveLegalUrl\(getConfiguredPrivacyPolicyUrl\(\), RTX5_PRIVACY_POLICY_URL\)/);
  assert.match(aboutScreenSource, /Linking\.openURL\(privacyPolicyUrl\)/);
  assert.match(aboutScreenSource, /case 'account-deletion':/);
  assert.match(aboutScreenSource, /router\.push\('\/settings\/account-deletion'\)/);
  assert.match(accountDeletionRouteSource, /<DeveloperContactRequestScreen mode="account-deletion" \/>/);
  assert.match(layoutSource, /<Stack\.Screen name='settings\/account-deletion'/);
  assert.match(aboutScreenSource, /buildAccountDeletionRequestMessage\(\{/);
});

// Verify that `legalLinks.ts` validates `http(s)://` URLs and falls back to the in-app `LegalDocumentScreen` when blank.
test('legal URL resolver rejects missing and relative policy URLs before opening externally', () => {
  const legalLinksSource = readSource('src/config/legalLinks.ts');
  const layoutSource = readSource('app/_layout.tsx');
  const routeSource = readSource('app/settings/legal.tsx');
  const screenSource = readSource('src/features/settings/LegalDocumentScreen.tsx');

  assert.match(legalLinksSource, /termsUrl: ''/);
  assert.match(legalLinksSource, /privacyPolicyUrl: ''/);
  assert.match(legalLinksSource, /\^https\?:\\\/\\\//);
  assert.match(routeSource, /document === 'terms' \? 'terms' : 'privacy'/);
  assert.match(layoutSource, /<Stack\.Screen name='settings\/legal'/);
  assert.match(screenSource, /getLegalDocument\(document\)/);
  assert.match(screenSource, /keyboardShouldPersistTaps="always"/);
  assert.match(screenSource, /canCancelContentTouches=\{Platform\.OS === 'ios'\}/);
});
