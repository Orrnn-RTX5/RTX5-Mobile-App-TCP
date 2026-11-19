// =============================================================================
// FILE: aboutPrivacyInAppSource.test.ts
//
// WHAT THIS TEST CHECKS (in simple words)
// The Privacy Policy opens INSIDE the app, in the same tap, from both places:
//   1. About > Privacy Policy row.
//   2. The "Privacy Policy" link in the Request Account Deletion form. There
//      the policy is drawn over the form, so the typed text is kept.
// It used to open the phone's browser, which was slow (the browser had to
// start and then download the page). The web copy is still reachable from a
// link at the end of the in-app policy page.
//
// This is a text check: it reads the source files and looks for exact code.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Cuts one hook callback out of a piece of source: from its declaration to the
// line that closes it with a dependency list (2-space indent).
const sliceCallback = (source: string, declaration: string): string => {
  const start = source.indexOf(declaration);
  assert.ok(start >= 0, `${declaration} must exist`);
  const end = source.indexOf('\n  }, [', start);
  assert.ok(end > start, `${declaration} must end with a dependency list`);

  return source.slice(start, end);
};

test('About > Privacy Policy opens the in-app policy in the tap, never the browser', () => {
  const source = readSource('src/features/settings/AboutScreen.tsx');
  const aboutScreen = source.slice(
    source.indexOf('export const AboutScreenInner'),
    source.indexOf('export function AboutScreen()'),
  );

  const handler = sliceCallback(aboutScreen, 'const handleOpenPrivacyPolicy = useCallback(');

  assert.match(handler, /showAboutDetailDestination\('privacy-policy'\)/);
  assert.doesNotMatch(handler, /Linking|openURL|openExternalUrl/);

  // About no longer reads the web address at all; the in-app page owns it.
  assert.doesNotMatch(source, /getConfiguredPrivacyPolicyUrl/);
});

test('the Account Deletion form shows the in-app policy over the form and keeps its text', () => {
  const source = readSource('src/features/settings/AboutScreen.tsx');
  const form = source.slice(
    source.indexOf('export function DeveloperContactRequestScreen('),
    source.indexOf('function AppNameMark('),
  );

  const handler = sliceCallback(form, 'const handleOpenPrivacyPolicy = useCallback(');

  assert.match(handler, /setPrivacyPolicyOpen\(true\)/);
  assert.match(handler, /router\.push\(\{ pathname: '\/settings\/legal', params: \{ document: 'privacy' \} \}\)/);
  assert.doesNotMatch(handler, /Linking|openURL|openExternalUrl|showAboutDetailDestination/);

  // The form stays mounted; the policy is drawn over it only while it is open.
  assert.match(
    form,
    /<ContactDeveloperScreen[\s\S]*\{privacyPolicyOpen \? \([\s\S]*<LegalDocumentScreen[\s\S]*onHostedBack=\{handleClosePrivacyPolicy\}/,
  );

  // While the policy is open, the Back button closes only the policy.
  assert.match(
    form,
    /BackHandler\.addEventListener\('hardwareBackPress', \(\) => \{\s*setPrivacyPolicyOpen\(false\);\s*return true;/,
  );
});

test('the in-app privacy page links to the configured web copy only', () => {
  const source = readSource('src/features/settings/LegalDocumentScreen.tsx');

  assert.match(source, /resolveLegalUrl\(undefined, getConfiguredPrivacyPolicyUrl\(\)\)/);
  assert.match(source, /\{!isTermsDocument && configuredPrivacyPolicyUrl \? \(/);
  assert.match(source, /Linking\.openURL\(configuredPrivacyPolicyUrl\)/);
});
