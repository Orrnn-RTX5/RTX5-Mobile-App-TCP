import React, { useSyncExternalStore, type PropsWithChildren } from 'react';
import { subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import { useUserPreferences } from '../../state/userPreferences';
import { hasTradingSession } from '../trade/tradeAuthPrompt';

function subscribeAccountSession(listener: () => void) {
  const unsubscribePreferences = useUserPreferences.subscribe(listener);
  const unsubscribeSession = subscribeActiveBrokerSession(listener);
  return () => { unsubscribePreferences(); unsubscribeSession(); };
}

/** Reset retained account screen trees when authentication state changes without redirecting to Login. */
export function AccountPageGate({ children }: PropsWithChildren<{ page: 'Trade' | 'History' }>) {
  const authenticated = useSyncExternalStore(subscribeAccountSession, hasTradingSession, hasTradingSession);
  return <React.Fragment key={authenticated ? 'authenticated' : 'guest'}>{children}</React.Fragment>;
}
