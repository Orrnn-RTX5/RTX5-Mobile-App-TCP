import React, { useEffect, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { resolveNextRetainedMount } from './companyRuntime';

export { resolveNextRetainedMount };

export interface RetainedLazyMountProps {
  /** True while the pane/tab is visible and active. */
  active: boolean;
  /** Optional style for the retained container wrapper. */
  style?: StyleProp<ViewStyle>;
  /** Content mounted lazily on the first `active === true` and retained thereafter. */
  children: React.ReactNode;
}

/**
 * Mirrors the web terminal's `RetainedLazyFeature`:
 * - Does NOT instantiate heavy children (e.g., `WebView`) while `active` starts `false`.
 * - Mounts once on the first `active === true`, and keeps children mounted across
 *   subsequent tab switches so scroll position and page state are preserved.
 */
export const RetainedLazyMount: React.FC<RetainedLazyMountProps> = React.memo(({
  active,
  style,
  children,
}) => {
  const [hasMounted, setHasMounted] = useState<boolean>(() => active);

  useEffect(() => {
    if (active && !hasMounted) {
      setHasMounted(true);
    }
  }, [active, hasMounted]);

  if (!resolveNextRetainedMount(hasMounted, active)) {
    return null;
  }

  return (
    <View
      style={[styles.container, !active && styles.hidden, style]}
      pointerEvents={active ? 'auto' : 'none'}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  hidden: {
    opacity: 0,
  },
});
