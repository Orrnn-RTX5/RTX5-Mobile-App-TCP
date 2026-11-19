// =============================================================================
// FILE: src/features/settings/loginBrokerPicker.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Connects the Login screen's broker picker bottom sheet (`ActionSheet`) to a
// tiny external open/closed store (`LoginBrokerPickerStore`) using React's
// `useSyncExternalStore`. Keeping the open state isolated here means tapping
// the broker selector opens the sheet without re-rendering the entire Login
// form behind it.
// =============================================================================

import React, { memo, useSyncExternalStore, type ComponentProps } from 'react';
import { ActionSheet } from '../../ui/components/ActionSheet';
import type { LoginBrokerPickerStore } from './loginBrokerPickerStore';

// Re-export the lightweight store factory so callers only need to import this module.
export { createLoginBrokerPickerStore, type LoginBrokerPickerStore } from './loginBrokerPickerStore';

// Subscribes a small consumer component to the broker picker's open/closed flag.
export function useLoginBrokerPickerOpen(store: LoginBrokerPickerStore): boolean {
  return useSyncExternalStore(store.subscribe, store.isOpen, store.isOpen);
}

// All standard action-sheet props except visibility and close handler, which come from the store.
type LoginBrokerPickerSheetProps = Omit<
  ComponentProps<typeof ActionSheet>,
  'visible' | 'onClose'
> & {
  store: LoginBrokerPickerStore;
};

// Isolated bottom sheet wrapper that opens and closes without re-rendering the entire Login form.
export const LoginBrokerPickerSheet = memo(function LoginBrokerPickerSheet({
  store,
  ...sheetProps
}: LoginBrokerPickerSheetProps) {
  const open = useLoginBrokerPickerOpen(store);

  return (
    <ActionSheet
      {...sheetProps}
      instantOpen={sheetProps.instantOpen}
      detent={sheetProps.detent}
      visible={open}
      onClose={store.close}
    />
  );
});

type LoginBrokerPickerExpandedStateProps = {
  store: LoginBrokerPickerStore;
  children: (expanded: boolean) => React.ReactElement;
};

// Render-prop wrapper so the picker button can reflect `expanded` for
// accessibility without the parent screen subscribing to the flag.
export const LoginBrokerPickerExpandedState = memo(function LoginBrokerPickerExpandedState({
  store,
  children,
}: LoginBrokerPickerExpandedStateProps) {
  const expanded = useLoginBrokerPickerOpen(store);
  return children(expanded);
});
