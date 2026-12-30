import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { resolveNextRetainedMount } from './companyRuntime';

export { resolveNextRetainedMount };

/** Default grace period (ms) to keep a hidden pane warm before unmounting it. */
export const DEFAULT_RETAIN_HIDDEN_MS = 45_000;

export interface RetainedLazyMountProps {
  /** True while the pane/tab is visible and active. */
  active: boolean;
  /**
   * Optional grace window (in ms) before unmounting hidden children after
   * `active` becomes `false`. Defaults to 45 s so hidden WebViews do not
   * execute JS/network or hold renderer RAM indefinitely. Pass `Infinity`
   * to disable automatic unmount.
   */
  retainMs?: number;
  /** Optional style for the retained container wrapper. */
  style?: StyleProp<ViewStyle>;
  /** Content mounted lazily on the first `active === true` and retained briefly when hidden. */
  children: React.ReactNode;
}

/**
 * Mirrors the web terminal's `RetainedLazyFeature` with a bounded hidden TTL:
 * - Does NOT instantiate heavy children (e.g., `WebView`) while `active` starts `false`.
 * - Mounts once on the first `active === true`, retains children across brief tab
 *   switches so scroll position and page state are preserved, and unmounts after
 *   `retainMs` of continuous inactivity on iOS/Web to reclaim memory/CPU.
 * - On Android, skips idle WebView eviction so unpatched binaries never run
 *   synchronous `RNCWebView.destroy()` / `JniUniquePtrImpl.destroy` on the UI
 *   thread (`RTX5-MOBILE-3Z`).
 */
export const RetainedLazyMount: React.FC<RetainedLazyMountProps> = React.memo(({
  active,
  retainMs = DEFAULT_RETAIN_HIDDEN_MS,
  style,
  children,
}) => {
  const [hasMounted, setHasMounted] = useState<boolean>(() => active);

  useEffect(() => {
    if (active) {
      if (!hasMounted) {
        setHasMounted(true);
      }
      return undefined;
    }

    if (Platform.OS === 'android') {
      return undefined;
    }

    if (!hasMounted || !Number.isFinite(retainMs) || retainMs < 0) {
      return undefined;
    }

    const timer = setTimeout(() => {
      setHasMounted(false);
    }, retainMs);

    return () => {
      clearTimeout(timer);
    };
  }, [active, hasMounted, retainMs]);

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
