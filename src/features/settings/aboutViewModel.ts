// =============================================================================
// FILE: src/features/settings/aboutViewModel.ts
//
// WHAT THIS FILE DOES (in simple words):
// Holds the static data and pure helper functions behind the "About" screen:
// the list of About actions (Rate, User Guide, Privacy Policy, Account Deletion,
// Report a Bug), developer contact categories, app-store URL builders for iOS
// and Android, email validation, and pre-filled support / account-deletion
// `mailto:` message builders.
//
// WHY IT EXISTS:
// Keeping formatting, store URLs, and email templates in a plain TypeScript
// module keeps the About screen UI clean and makes this logic easy to unit test.
// =============================================================================

import type Ionicons from '@expo/vector-icons/Ionicons';
import { DEFAULT_APP_LEGAL_LINKS } from '../../config/legalLinks';

// Data types describing About rows, support categories, app-store targets, and email builder inputs.
export type AboutActionId =
  | 'rate-experience'
  | 'user-guide'
  | 'privacy-policy'
  | 'account-deletion'
  | 'contact-developer';

export type AboutAction = {
  id: AboutActionId;
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
};

export type AboutContactCategory = {
  id: string;
  label: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
};

export type AboutExternalLinks = {
  androidPackageName: string;
  iosAppStoreId?: string | null;
  iosSearchTerm: string;
  userGuideUrl: string;
  termsUrl: string;
  privacyPolicyUrl: string;
  developerEmail: string;
};

export type AboutStoreTarget = {
  primaryUrl: string;
  fallbackUrl: string;
  storeLabel: string;
};

export type AboutDeveloperMailOptions = {
  appName: string;
  appVersion: string;
  appBuildVersion?: string | null;
  platform: string;
  category: AboutContactCategory | null;
  requesterName?: string;
  requesterEmail?: string;
  title?: string;
  message?: string;
  developerEmail?: string;
};

// Basic email syntax check (non-empty local part, "@", domain, and dot suffix).
const CONTACT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Default store identifiers, guide link, legal URLs, and developer support email.
export const ABOUT_EXTERNAL_LINKS: AboutExternalLinks = {
  androidPackageName: 'com.rtx5.app',
  iosSearchTerm: 'RTX5',
  userGuideUrl: 'https://rtx5.app/user-guide',
  termsUrl: DEFAULT_APP_LEGAL_LINKS.termsUrl,
  privacyPolicyUrl: DEFAULT_APP_LEGAL_LINKS.privacyPolicyUrl,
  developerEmail: DEFAULT_APP_LEGAL_LINKS.developerEmail,
};

// Ordered menu rows displayed on the main About screen.
export const ABOUT_ACTIONS: AboutAction[] = [
  {
    id: 'rate-experience',
    title: 'Rate your experience',
    icon: 'star',
  },
  {
    id: 'user-guide',
    title: 'User guide',
    icon: 'book-outline',
  },
  {
    id: 'privacy-policy',
    title: 'Privacy Policy',
    icon: 'shield-checkmark-outline',
  },
  {
    id: 'account-deletion',
    title: 'Request Account Deletion',
    icon: 'person-remove-outline',
  },
  {
    id: 'contact-developer',
    title: 'Report a Bug',
    icon: 'bug-outline',
  },
];

export type AccountDeletionTitlePreset = Readonly<{
  title: string;
  subtitle: string;
}>;

// Valid subject presets for the Request Account Deletion Title sheet.
export const ACCOUNT_DELETION_TITLE_OPTIONS: readonly AccountDeletionTitlePreset[] = [
  {
    title: 'Account deletion request',
    subtitle: 'Delete my RTX5 app account and profile data.',
  },
  {
    title: 'Delete my trading account and personal data',
    subtitle: 'Remove both my trading account and personal details.',
  },
  {
    title: 'Delete my demo trading account',
    subtitle: 'Remove a practice demo account I no longer use.',
  },
  {
    title: 'Close account and remove saved data',
    subtitle: 'Close my account and clear stored contact information.',
  },
  {
    title: 'Permanent personal data erasure request',
    subtitle: 'Erase all eligible personal records under privacy rules.',
  },
  {
    title: 'Delete duplicate or unused account',
    subtitle: 'Remove an extra or inactive account linked to my email.',
  },
  {
    title: 'Withdraw consent and delete account',
    subtitle: 'Revoke personal data consent and close my account.',
  },
  {
    title: 'Confirm account and data deletion',
    subtitle: 'Request confirmation that my account data was deleted.',
  },
];

// Flat title list kept for quick checks and tests.
export const ACCOUNT_DELETION_TITLE_PRESETS: readonly string[] =
  ACCOUNT_DELETION_TITLE_OPTIONS.map((option) => option.title);

// Selectable support categories offered when contacting the developer team.
export const ABOUT_CONTACT_CATEGORIES: AboutContactCategory[] = [
  {
    id: 'bug-report',
    label: 'Bug Report',
    subtitle: 'Report broken UI, crashes, or unexpected behavior.',
    icon: 'bug-outline',
  },
  {
    id: 'feature-request',
    label: 'Feature Request',
    subtitle: 'Suggest a product improvement for a future release.',
    icon: 'bulb-outline',
  },
  {
    id: 'trading-account-problem',
    label: 'Trading Account Problem',
    subtitle: 'Login, account, order ticket, position, or access issue.',
    icon: 'flash-outline',
  },
  {
    id: 'account-deletion',
    label: 'Account Deletion',
    subtitle: 'Request deletion of your app account and related personal data.',
    icon: 'person-remove-outline',
  },
  {
    id: 'other',
    label: 'Other',
    subtitle: 'Send another developer support request.',
    icon: 'ellipsis-horizontal-outline',
  },
];

// Turns React Native's Platform.OS string ("ios", "android", "web") into a readable label.
export function formatAboutPlatform(platform: string): string {
  switch (platform) {
    case 'ios':
      return 'iOS';
    case 'android':
      return 'Android';
    case 'web':
      return 'Web preview';
    default:
      return platform ? platform.toUpperCase() : 'Native';
  }
}

// Formats the visible version string shown on the About screen (e.g. "Version 1.2.3").
export function resolveAboutBuildLabel({
  appVersion,
}: {
  appVersion: string;
  appBuildVersion?: string | null;
}): string {
  const normalizedVersion = appVersion.trim() || 'Local';

  return `Version ${normalizedVersion}`;
}

// Picks the native app store URL and web fallback URL for "Rate your experience" on Android, iOS, or Web.
export function getAboutStoreTarget(
  platform: string,
  links: AboutExternalLinks = ABOUT_EXTERNAL_LINKS,
): AboutStoreTarget {
  // Android prefers the Google Play deep link, falling back to the Play Store web page.
  if (platform === 'android') {
    return {
      primaryUrl: `market://details?id=${encodeURIComponent(links.androidPackageName)}`,
      fallbackUrl: `https://play.google.com/store/apps/details?id=${encodeURIComponent(links.androidPackageName)}`,
      storeLabel: 'Google Play',
    };
  }

  // iOS opens the exact App Store listing if an ID is configured, otherwise searches by app name.
  const encodedSearchTerm = encodeURIComponent(links.iosSearchTerm);
  const iosAppStoreId = links.iosAppStoreId?.trim();
  if (platform === 'ios') {
    if (iosAppStoreId) {
      return {
        primaryUrl: `itms-apps://itunes.apple.com/app/id${encodeURIComponent(iosAppStoreId)}`,
        fallbackUrl: `https://apps.apple.com/app/id${encodeURIComponent(iosAppStoreId)}`,
        storeLabel: 'App Store',
      };
    }

    return {
      primaryUrl: `itms-apps://itunes.apple.com/search?term=${encodedSearchTerm}&entity=software`,
      fallbackUrl: `https://apps.apple.com/us/search?term=${encodedSearchTerm}`,
      storeLabel: 'App Store',
    };
  }

  // Web and any other platform fall back to standard browser store URLs.
  return {
    primaryUrl: `https://play.google.com/store/apps/details?id=${encodeURIComponent(links.androidPackageName)}`,
    fallbackUrl: `https://apps.apple.com/us/search?term=${encodedSearchTerm}`,
    storeLabel: 'App store',
  };
}

// Looks up a support category object by its string ID, returning null if not found.
export function getAboutContactCategory(categoryId: string): AboutContactCategory | null {
  return ABOUT_CONTACT_CATEGORIES.find((category) => category.id === categoryId) ?? null;
}

// Checks whether a user-entered email looks valid and fits within the RFC 254-character limit.
export function isValidDeveloperContactEmail(email: string): boolean {
  const trimmedEmail = email.trim();

  return trimmedEmail.length <= 254 && CONTACT_EMAIL_PATTERN.test(trimmedEmail);
}

// Builds the pre-filled email body requesting account and personal-data deletion.
export function buildAccountDeletionRequestMessage({
  accountId,
  server,
}: {
  accountId?: string | number | null;
  server?: string | null;
}): string {
  const normalizedAccountId = String(accountId ?? '').trim() || 'Not provided';
  const normalizedServer = server?.trim() || 'Not provided';

  return [
    'Please delete my RTX5 app account and related personal data.',
    '',
    'Account details:',
    `Account login: ${normalizedAccountId}`,
    `Server: ${normalizedServer}`,
    '',
    'I understand that some records may need to be retained where required by law or financial-service obligations.',
  ].join('\n');
}

// Builds a URL-encoded `mailto:` link containing app version, platform, category, and user message.
export function buildDeveloperMailto({
  appName,
  appVersion,
  appBuildVersion,
  platform,
  category,
  requesterName,
  requesterEmail,
  title,
  message,
  developerEmail = ABOUT_EXTERNAL_LINKS.developerEmail,
}: AboutDeveloperMailOptions): string {
  const categoryLabel = category?.label ?? 'Unselected category';
  const trimmedTitle = title?.trim();
  const subject = trimmedTitle || `[${appName}] ${categoryLabel}`;

  // Assemble structured metadata lines followed by a blank line and the user's message.
  const bodyLines = [
    `App: ${appName}`,
    `Version: ${appVersion}`,
    ...(appBuildVersion?.trim() ? [`Build: ${appBuildVersion.trim()}`] : []),
    `Platform: ${platform}`,
    `Category: ${categoryLabel}`,
    `Name: ${requesterName?.trim() || 'Not provided'}`,
    `Email: ${requesterEmail?.trim() || 'Not provided'}`,
    `Title: ${trimmedTitle || 'Not provided'}`,
    '',
    message?.trim() || 'Describe the issue or feedback here.',
  ];

  return `mailto:${developerEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyLines.join('\n'))}`;
}
