// ============================================================================
// FILE: accountEnvironmentBadge.ts
//
// WHAT THIS FILE DOES (in simple words):
// Every account card shows a small badge that tells the account kind:
// Demo / Real / Contest / Undefined
// This file holds:
// 1. the text and colours of each badge (for dark theme and light theme),
// 2. the rules that decide WHICH badge an account gets.
//
// THE MAIN RULE: never guess. If the backend did not tell us clearly what kind
// of account this is, the badge is "Undefined". We never show "Real" by default.
//
// WORDS USED HERE:
// environment = the kind of account (demo, real, contest, unknown).
// source = WHERE that answer came from, so we know how much to trust it.
// group = the group name the broker gave to the account, like "demo\STD".
// ============================================================================
//
// Bring in the account-kind rules and types from the domain folder.
import {
  // resolveAccountEnvironment = works out demo/real/contest from backend data such as the group
  // name.
  resolveAccountEnvironment,

  // AccountEnvironment = the type 'demo' | 'real' | 'contest' | 'unknown'.
  type AccountEnvironment,

  // AccountEnvironmentSource = the type that says where the answer came from.
  type AccountEnvironmentSource,

  // BackendAccountEnvironmentSource = the same idea, but only answers that came from the backend.
  type BackendAccountEnvironmentSource,
} from '../../../domain/accountType';

// The two themes of the app.
export type AccountEnvironmentBadgeThemeMode = 'light' | 'dark';

// Where the badge is drawn: on a normal card, or on the big coloured "hero" header.
export type AccountEnvironmentBadgeSurface = 'card' | 'hero';

// All the values one badge needs. Readonly = they cannot be changed.
export type AccountEnvironmentBadgeDefinition = Readonly<{
  // label = the text on the badge.
  label: string;

  // color = text colour in DARK theme.
  color: string;

  // backgroundColor = background colour in DARK theme.
  backgroundColor: string;

  // The next three are for LIGHT theme on a normal card: text, background and border colour.
  lightColor: string;
  lightBackgroundColor: string;
  lightBorderColor: string;

  // The next three are for LIGHT theme on the hero header: text, background and border colour.
  heroLightColor: string;
  heroLightBackgroundColor: string;
  heroLightBorderColor: string;
}>;

// The final, ready-to-draw badge after the theme was chosen.
export type ResolvedAccountEnvironmentBadge = Readonly<{
  label: string;
  color: string;
  backgroundColor: string;

  // borderColor is optional. The dark theme badge has no border.
  borderColor?: string;
}>;

// The table of all four badges. Colours are written as hex codes or rgba() values.
// Presentation only: backend type/group evidence supplies the environment.
export const SETTINGS_ACCOUNT_ENVIRONMENT_BADGES = {
  // DEMO account badge (green).
  demo: {
    label: 'Demo',
    color: '#4ADE80',
    backgroundColor: '#143D28',
    lightColor: '#15803D',
    lightBackgroundColor: '#DCFCE7',
    lightBorderColor: '#BBF7D0',
    heroLightColor: '#FFFFFF',
    heroLightBackgroundColor: 'rgba(255, 255, 255, 0.18)',
    heroLightBorderColor: 'rgba(255, 255, 255, 0.28)',
  },

  // REAL account badge (yellow / amber).
  real: {
    label: 'Real',
    color: '#FACC15',
    backgroundColor: '#45380B',
    lightColor: '#B45309',
    lightBackgroundColor: '#FEF3C7',
    lightBorderColor: '#FDE68A',
    heroLightColor: '#FEF08A',
    heroLightBackgroundColor: 'rgba(250, 204, 21, 0.22)',
    heroLightBorderColor: 'rgba(253, 224, 71, 0.36)',
  },

  // CONTEST account badge (blue).
  contest: {
    label: 'Contest',
    color: '#60A5FA',
    backgroundColor: '#162C51',
    lightColor: '#1D4ED8',
    lightBackgroundColor: '#DBEAFE',
    lightBorderColor: '#BFDBFE',
    heroLightColor: '#E0F2FE',
    heroLightBackgroundColor: 'rgba(56, 189, 248, 0.24)',
    heroLightBorderColor: 'rgba(125, 211, 252, 0.36)',
  },

  // UNKNOWN account badge (grey). The user sees the word "Undefined".
  unknown: {
    label: 'Undefined',
    color: '#D1D5DB',
    backgroundColor: '#303030',
    lightColor: '#475569',
    lightBackgroundColor: '#E2E8F0',
    lightBorderColor: '#CBD5E1',
    heroLightColor: 'rgba(255, 255, 255, 0.88)',
    heroLightBackgroundColor: 'rgba(255, 255, 255, 0.12)',
    heroLightBorderColor: 'rgba(255, 255, 255, 0.22)',
  },

// "as const" keeps the exact values. "satisfies" makes TypeScript check that every
// account kind has a badge and that no field is missing.
} as const satisfies Record<AccountEnvironment, AccountEnvironmentBadgeDefinition>;

// ---- resolveAccountEnvironmentBadgeTheme -----------------------------------
// Takes one badge from the table and returns the colours for the current theme.
export function resolveAccountEnvironmentBadgeTheme(
  // badge = one entry of the table above.
  badge: AccountEnvironmentBadgeDefinition,

  // themeMode = 'light' or 'dark'.
  themeMode: AccountEnvironmentBadgeThemeMode,

  // surface = 'card' or 'hero'. If it is not given, 'card' is used.
  surface: AccountEnvironmentBadgeSurface = 'card',
): ResolvedAccountEnvironmentBadge {
  // LIGHT theme:
  if (themeMode === 'light') {
    // Light theme on the hero header: use the three "heroLight" colours.
    if (surface === 'hero') {
      return {
        label: badge.label,
        color: badge.heroLightColor,
        backgroundColor: badge.heroLightBackgroundColor,
        borderColor: badge.heroLightBorderColor,
      };
    }

    // Light theme on a normal card: use the three "light" colours.
    return {
      label: badge.label,
      color: badge.lightColor,
      backgroundColor: badge.lightBackgroundColor,
      borderColor: badge.lightBorderColor,
    };
  }

  // DARK theme (card and hero look the same): use the dark colours, with no border.
  return {
    label: badge.label,
    color: badge.color,
    backgroundColor: badge.backgroundColor,
  };
}

// ---- resolveSettingsAccountEnvironment --------------------------------------
// Decides the badge of the ACTIVE (currently logged-in) account.
// It has two inputs and picks the more trustworthy one.
export function resolveSettingsAccountEnvironment(
  // account = fresh account details from the server. Undefined while still loading.
  account: {
    accountEnvironment: AccountEnvironment;
    accountEnvironmentSource: BackendAccountEnvironmentSource;
  } | undefined,

  // session = what the login session remembers about this account.
  session: { accountType: AccountEnvironment; source: AccountEnvironmentSource },
): AccountEnvironment {
  // CASE 1: we have fresh account details AND they are useful. "Useful" means:
  // A supplied but unrecognized group must show Undefined even if the session
  // previously classified this account. A response without evidence can still
  // retain verified session data while account details load or refresh.
  if (account && (
    // the server gave a clear kind (demo/real/contest),
    account.accountEnvironment !== 'unknown'

    // OR the answer was worked out from a group name the server sent. If that group
    // name was not recognised, the honest answer is "unknown" (Undefined).
    || account.accountEnvironmentSource === 'backend-group'
  )) {
    // Use the answer from the fresh account details.
    return account.accountEnvironment;
  }

  // CASE 2: there are no useful fresh details. Trust the session only if its answer
  // came from the backend ('backend-explicit' or 'backend-group').
  return session.source === 'backend-explicit' || session.source === 'backend-group'

    // Trusted: use the kind remembered by the session.
    ? session.accountType

    // Not trusted (an old guess or a fallback): show "unknown".
    : 'unknown';
}

// ---- resolveSavedAccountEnvironmentForDisplay -------------------------------
// Decides the badge of a SAVED account in the "Other Accounts" list.
export function resolveSavedAccountEnvironmentForDisplay(account: {
  // accountType = the kind that was stored with the saved account.
  accountType: AccountEnvironment;

  // accountEnvironmentSource = where that stored kind came from.
  accountEnvironmentSource: AccountEnvironmentSource;

  // rawGroup = the exact group name from the broker, if it was stored.
  rawGroup?: string;
}): AccountEnvironment {
  // RULE 1: the backend told us the kind clearly, and it is a known kind.
  // Explicit backend types outrank groups. Reclassify saved group evidence
  // so entries written by the old "any group is Real" rule show Undefined.
  if (account.accountEnvironmentSource === 'backend-explicit'
    && account.accountType !== 'unknown') {
    // That is the strongest proof, so use it.
    return account.accountType;
  }

  // RULE 2: we have a stored group name. Work the kind out again from that name,
  // using today's rules. This fixes old entries that were saved as "Real" by mistake.
  if (account.rawGroup?.trim()) {
    return resolveAccountEnvironment({ group: account.rawGroup });
  }

  // RULE 3: there is no group name. Use the same trust check as the active account,
  // with "no fresh details" (undefined) as the first input.
  return resolveSettingsAccountEnvironment(undefined, {
    accountType: account.accountType,
    source: account.accountEnvironmentSource,
  });
}
