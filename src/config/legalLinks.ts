// =============================================================================
// FILE: src/config/legalLinks.ts
//
// WHAT THIS FILE DOES
//   Holds the legal links and contact e-mails that the app shows:
//   - the Terms and Conditions web page,
//   - the Privacy Policy web page,
//   - the developer e-mail and the customer support e-mail.
//
// WHERE THE VALUES COME FROM
//   1. First choice: build settings (EXPO_PUBLIC_TERMS_URL and the others).
//      Expo copies EXPO_PUBLIC_... values into the app when it is bundled.
//      The production values are in eas.json (and in config/production.env).
//   2. If a build setting is missing or empty: the default values in
//      SECTION 1 below.
//
// WHO USES IT
//   - app/register.tsx, AboutScreen and LegalDocumentScreen: the links.
//   - AboutScreen: the developer e-mail.
//   - SettingsScreen and SidebarDrawer: the support e-mail.
//   - helpViewModel and aboutViewModel: the default values.
//
// CAREFUL
//   Two tests read this file as plain text and look for some exact lines:
//   the two empty default links, the web-link check in resolveLegalUrl(), the
//   default support e-mail line, and the name of the support e-mail function.
//   (See src/utils/appStorePrivacyCompliance.test.ts and
//   src/features/settings/helpViewModel.test.ts.)
//   If you change those lines, update those tests too.
// =============================================================================

// -----------------------------------------------------------------------------
// SECTION 1 - The shape of the data, and the default values
// -----------------------------------------------------------------------------

// The four values this file provides. All of them are plain text (string).
export type AppLegalLinks = {
  termsUrl: string; // web address of the Terms and Conditions page
  privacyPolicyUrl: string; // web address of the Privacy Policy page
  developerEmail: string; // e-mail address of the app developer
  supportEmail: string; // e-mail address for customer support
};

// The values used when a build setting is missing.
// The two links are EMPTY on purpose: the app must never open a made-up link.
// An empty link means "no link"; resolveLegalUrl() in SECTION 3 handles that.
export const DEFAULT_APP_LEGAL_LINKS: AppLegalLinks = {
  termsUrl: '',
  privacyPolicyUrl: '',
  developerEmail: 'support@rtx5.app',
  supportEmail: 'support@orrnn.com',
};

// Canonical public RTX5 legal document pages used when broker/build settings
// omit legal URLs or still point at a retired web-terminal shell route.
export const RTX5_TERMS_AND_CONDITIONS_URL = 'https://rtx5.orrnn.com/terms-conditions';
export const RTX5_PRIVACY_POLICY_URL = 'https://rtx5.orrnn.com/privacy-policy';

// -----------------------------------------------------------------------------
// SECTION 2 - Read each value from the build settings
//
// Note: each build setting is written out in full, like
// process.env.EXPO_PUBLIC_TERMS_URL. Expo can only copy a value into the app
// when it is written exactly like that, so do not shorten it (for example by
// first saving process.env in another variable).
// -----------------------------------------------------------------------------

// Small helper used by the four functions below.
// - value: the text from the build setting (can be missing = undefined).
// - fallback: what to use if the value is missing or only spaces.
const resolveConfiguredValue = (value: string | undefined, fallback: string) => {
  // Remove spaces at both ends. "?." keeps this safe when value is undefined.
  const trimmed = value?.trim();

  // An empty text counts as "false", so "||" picks the fallback in that case.
  return trimmed || fallback;
};

// Terms and Conditions link: build setting EXPO_PUBLIC_TERMS_URL,
// otherwise the default (empty = no link).
export const getConfiguredTermsUrl = () => (
  resolveConfiguredValue(process.env.EXPO_PUBLIC_TERMS_URL, DEFAULT_APP_LEGAL_LINKS.termsUrl)
);

// Privacy Policy link: build setting EXPO_PUBLIC_PRIVACY_POLICY_URL,
// otherwise the default (empty = no link).
export const getConfiguredPrivacyPolicyUrl = () => (
  resolveConfiguredValue(process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL, DEFAULT_APP_LEGAL_LINKS.privacyPolicyUrl)
);

// Developer e-mail: build setting EXPO_PUBLIC_DEVELOPER_EMAIL,
// otherwise the default from SECTION 1.
export const getConfiguredDeveloperEmail = () => (
  resolveConfiguredValue(process.env.EXPO_PUBLIC_DEVELOPER_EMAIL, DEFAULT_APP_LEGAL_LINKS.developerEmail)
);

// Support e-mail: build setting EXPO_PUBLIC_SUPPORT_EMAIL,
// otherwise the default from SECTION 1.
export const getConfiguredSupportEmail = () => (
  resolveConfiguredValue(process.env.EXPO_PUBLIC_SUPPORT_EMAIL, DEFAULT_APP_LEGAL_LINKS.supportEmail)
);

// -----------------------------------------------------------------------------
// SECTION 3 - Pick a safe web link to open
// -----------------------------------------------------------------------------

/**
 * Chooses which link to open.
 * - primaryUrl: the link we want to use first (can be missing).
 * - fallbackUrl: the link to use if the first one is not a valid web link.
 * A link counts as valid only if it starts with "http://" or "https://"
 * (upper or lower case does not matter). Other text, such as a relative path
 * like "/privacy", is refused.
 * If neither link is valid, it returns '' (empty text = do not open anything).
 */
export const resolveLegalUrl = (
  primaryUrl: string | null | undefined,
  fallbackUrl: string,
) => {
  // Remove spaces at both ends of the first link (safe if it is null/undefined).
  const normalizedPrimary = primaryUrl?.trim();

  // The pattern between the two slashes means "starts with http:// or https://".
  // How to read it: the caret (^) means "at the very start", "s?" means "the
  // letter s may or may not be there", each backslash-slash pair is one "/"
  // character, and the "i" at the end means "ignore upper/lower case".
  // .test(...) answers true or false.
  if (normalizedPrimary && /^https?:\/\//i.test(normalizedPrimary)) {
    return normalizedPrimary;
  }

  // The first link is missing or not a web link: check the fallback the same way.
  const normalizedFallback = fallbackUrl.trim();

  // Use the fallback if it is a web link, otherwise give back empty text.
  // ("condition ? A : B" means "if condition is true use A, otherwise B".)
  return /^https?:\/\//i.test(normalizedFallback) ? normalizedFallback : '';
};
