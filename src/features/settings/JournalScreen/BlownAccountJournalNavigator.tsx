// =============================================================================
// FILE: src/features/settings/JournalScreen/BlownAccountJournalNavigator.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Runs invisibly in the background and automatically opens the Journal screen
// if the user's active trading account gets "blown" — meaning its live equity
// drops from a positive amount (> 0) down to zero or below (<= 0).
//
// HOW IT WORKS:
// It renders `null` (no UI) and subscribes to `useLiveAccountState`. Whenever a
// fresh, non-stale equity update arrives for the currently logged-in account,
// it compares the new equity with the last remembered equity for that same
// session scope. Only a genuine positive-to-zero/negative drop triggers
// `showSidebarDestination('journal', 'programmatic')` so stale snapshots or
// switching accounts never cause accidental navigation.
//
// WORDS USED:
// - Equity: the real-time value of a trading account (balance + floating profit
//   or loss from open trades).
// - Blown account: an account whose equity falls to zero or negative after
//   heavy losses or a stop-out.
// - Session scope: a unique string identifying the active broker + account so
//   numbers from one account are never compared against another account.
// =============================================================================

import { useEffect, useRef } from 'react';

import { getActiveBrokerSession } from '../../../state/activeBrokerSession';
import { buildJournalSessionScopeKey } from '../../../state/journalSessionScope';
import { useLiveAccountState } from '../../../state/liveAccountState';
import { showSidebarDestination } from '../../../ui/components/sidebarDestinationHostController';

type EquityBaseline = {
  sessionScope: string;
  equity: number;
};

// Pure rule check: returns true only when an account's known equity moved from
// strictly positive (> 0) to zero or negative (<= 0).
export function shouldOpenJournalForEquityTransition(
  previousEquity: number | undefined,
  nextEquity: number,
): boolean {
  return previousEquity !== undefined && previousEquity > 0 && nextEquity <= 0;
}

const accountLoginsMatch = (left: string | number, right: string | number): boolean => {
  const leftText = String(left).trim();
  const rightText = String(right).trim();
  if (leftText === rightText) return true;
  const leftNumber = Number(leftText);
  const rightNumber = Number(rightText);

  return leftText !== ''
    && rightText !== ''
    && Number.isFinite(leftNumber)
    && Number.isFinite(rightNumber)
    && leftNumber === rightNumber;
};

const isAndroidPlatform = (): boolean => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: string } };
    return rn?.Platform?.OS === 'android';
  } catch {
    return false;
  }
};

const pushNativeJournalRoute = (): boolean => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const expoRouter = require('expo-router') as {
      router?: { push?: (href: string) => void };
    };
    if (typeof expoRouter?.router?.push === 'function') {
      expoRouter.router.push('/settings/journal');
      return true;
    }
  } catch {
    // Fallback to hosted destination if Expo Router is unavailable.
  }
  return false;
};

/**
 * Reveals the Journal when fresh equity for the active account moves from a
 * valid positive value to zero or below. On Android, navigates via the native
 * Stack (`/settings/journal`) to avoid waking `SidebarDestinationHost`. Missing/
 * stale metrics and old account snapshots never establish a baseline or trigger
 * navigation.
 */
export function BlownAccountJournalNavigator() {
  const baselineRef = useRef<EquityBaseline | null>(null);

  useEffect(() => useLiveAccountState.subscribe((metrics) => {
    const session = getActiveBrokerSession();
    if (!session) {
      baselineRef.current = null;
      return;
    }

    const sessionScope = buildJournalSessionScopeKey(session);
    if (baselineRef.current?.sessionScope !== sessionScope) {
      baselineRef.current = null;
    }

    const hasFreshEquity = metrics.metricFlags.equity
      && !metrics.staleMetricFlags.equity
      && Number.isFinite(metrics.equity)
      && accountLoginsMatch(metrics.login, session.accountLogin);

    if (!hasFreshEquity) return;

    const previousEquity = baselineRef.current?.equity;
    baselineRef.current = { sessionScope, equity: metrics.equity };
    if (shouldOpenJournalForEquityTransition(previousEquity, metrics.equity)) {
      if (isAndroidPlatform()) {
        if (!pushNativeJournalRoute()) {
          showSidebarDestination('journal', 'programmatic');
        }
      } else {
        showSidebarDestination('journal', 'programmatic');
      }
    }
  }), []);

  return null;
}
