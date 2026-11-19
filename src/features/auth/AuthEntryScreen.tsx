// =============================================================================
// FILE: src/features/auth/AuthEntryScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Acts as a tiny, invisible bridge screen for navigation routes like `/login`
// and `/register`. Instead of rendering a duplicate login page on top of the
// navigation stack, it opens the app's single shared authentication modal
// (managed by `GuestFlowHost`) and immediately navigates back to the Quotes tab
// so there is always only one tab bar on screen.
//
// HOW IT WORKS:
// - Only runs while this route is actively focused and a public broker context
//   is ready, preventing old background stack screens from accidentally reopening
//   login later.
// - On iOS, it defers opening the modal until the Quotes tab is visible
//   (`deferAuthEntryUntilQuotes`) to avoid a native UIKit transition race where
//   an invisible modal could block taps. On Android, it opens immediately.
// =============================================================================

import { useIsFocused } from '@react-navigation/native';
import { useEffect, useSyncExternalStore } from 'react';
import { router, usePathname } from 'expo-router';
import { Platform } from 'react-native';
import { getPublicBrokerContext, subscribePublicBrokerContext } from '../../state/publicBrokerContext';
import { deferAuthEntryUntilQuotes, openAuthFlow } from '../trade/authFlowState';
import { hideRegisterLaunch } from '../settings/registerLaunchController';
import { hideBrokerDetailLaunch } from '../settings/brokerDetailLaunchController';

export function AuthEntryScreen({ form }: { form: 'login' | 'demo' }) {
  const pathname = usePathname();
  const focused = useIsFocused();
  const context = useSyncExternalStore(subscribePublicBrokerContext, getPublicBrokerContext, getPublicBrokerContext);
  useEffect(() => {
    // Native stacks retain blurred entries. They must not redirect later tab
    // changes or reopen authentication after the user dismisses the modal.
    if (!context || !focused || !/^\/(?:login|register|register-entry|settings\/broker-detail)$/.test(pathname)) return;
    hideRegisterLaunch(); hideBrokerDetailLaunch();
    if (Platform.OS === 'ios') {
      // Presenting now races UIKit's removal of this native stack screen and
      // can leave an invisible modal intercepting the hamburger on Quotes.
      deferAuthEntryUntilQuotes(form, pathname);

      // Keep one dashboard: replacing this entry would duplicate the tabs
      // already below it and retain a native screen over guest touch surfaces.
      router.dismissTo('/(tabs)/quotes');
      return;
    }

    openAuthFlow(undefined, form, pathname);
    router.dismissTo('/(tabs)/quotes');
  }, [context, form, pathname, focused]);

  return null;
}
