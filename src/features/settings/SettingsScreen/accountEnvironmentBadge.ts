import {
  resolveAccountEnvironment,
  type AccountEnvironment,
  type AccountEnvironmentSource,
  type BackendAccountEnvironmentSource,
} from '../../../domain/accountType';

export type AccountEnvironmentBadgeThemeMode = 'light' | 'dark';
export type AccountEnvironmentBadgeSurface = 'card' | 'hero';

export type AccountEnvironmentBadgeDefinition = Readonly<{
  label: string;
  color: string;
  backgroundColor: string;
  lightColor: string;
  lightBackgroundColor: string;
  lightBorderColor: string;
  heroLightColor: string;
  heroLightBackgroundColor: string;
  heroLightBorderColor: string;
}>;

export type ResolvedAccountEnvironmentBadge = Readonly<{
  label: string;
  color: string;
  backgroundColor: string;
  borderColor?: string;
}>;

// Presentation only: backend type/group evidence supplies the environment.
export const SETTINGS_ACCOUNT_ENVIRONMENT_BADGES = {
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
} as const satisfies Record<AccountEnvironment, AccountEnvironmentBadgeDefinition>;

export function resolveAccountEnvironmentBadgeTheme(
  badge: AccountEnvironmentBadgeDefinition,
  themeMode: AccountEnvironmentBadgeThemeMode,
  surface: AccountEnvironmentBadgeSurface = 'card',
): ResolvedAccountEnvironmentBadge {
  if (themeMode === 'light') {
    if (surface === 'hero') {
      return {
        label: badge.label,
        color: badge.heroLightColor,
        backgroundColor: badge.heroLightBackgroundColor,
        borderColor: badge.heroLightBorderColor,
      };
    }
    return {
      label: badge.label,
      color: badge.lightColor,
      backgroundColor: badge.lightBackgroundColor,
      borderColor: badge.lightBorderColor,
    };
  }
  return {
    label: badge.label,
    color: badge.color,
    backgroundColor: badge.backgroundColor,
  };
}

export function resolveSettingsAccountEnvironment(
  account: {
    accountEnvironment: AccountEnvironment;
    accountEnvironmentSource: BackendAccountEnvironmentSource;
  } | undefined,
  session: { accountType: AccountEnvironment; source: AccountEnvironmentSource },
): AccountEnvironment {
  // A supplied but unrecognized group must show Undefined even if the session
  // previously classified this account. A response without evidence can still
  // retain verified session data while account details load or refresh.
  if (account && (
    account.accountEnvironment !== 'unknown'
    || account.accountEnvironmentSource === 'backend-group'
  )) {
    return account.accountEnvironment;
  }
  return session.source === 'backend-explicit' || session.source === 'backend-group'
    ? session.accountType
    : 'unknown';
}

export function resolveSavedAccountEnvironmentForDisplay(account: {
  accountType: AccountEnvironment;
  accountEnvironmentSource: AccountEnvironmentSource;
  rawGroup?: string;
}): AccountEnvironment {
  // Explicit backend types outrank groups. Reclassify saved group evidence
  // so entries written by the old "any group is Real" rule show Undefined.
  if (account.accountEnvironmentSource === 'backend-explicit'
    && account.accountType !== 'unknown') {
    return account.accountType;
  }
  if (account.rawGroup?.trim()) {
    return resolveAccountEnvironment({ group: account.rawGroup });
  }
  return resolveSettingsAccountEnvironment(undefined, {
    accountType: account.accountType,
    source: account.accountEnvironmentSource,
  });
}
