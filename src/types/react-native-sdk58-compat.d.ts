// ============================================================================
// FILE: src/types/react-native-sdk58-compat.d.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Augments the `'react-native'` TypeScript module declaration to restore two
//   legacy React Native type definitions that are missing or hidden under Expo
//   SDK 58 / React Native 0.88 when `"customConditions": ["react-native",
//   "react-native-legacy-deep-imports"]` is enabled in `tsconfig.json`:
//     1. `StyleSheet.absoluteFillObject`: Declares the standard
//        `{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }`
//        `AbsoluteFillStyle` constant on the `StyleSheet` namespace.
//     2. `InteractionManager`: Re-declares the `InteractionManager` namespace
//        (`runAfterInteractions`, `createInteractionHandle`,
//        `clearInteractionHandle`, `setDeadline`), which React Native 0.88
//        omitted from `types_DEPRECATED/index.d.ts`.
//
// WHAT THIS FILE DOES IN THE UI:
//   - `StyleSheet.absoluteFillObject` is used directly across UI components and
//     screens (`app/(tabs)/_layout.tsx`, `app/login.tsx`, `ActionSheet.tsx`,
//     `SidebarDrawer.tsx`, `SidebarDestinationHost.tsx`, `TradeFeedbackModal.tsx`,
//     `ChartTradeSheetPortal.tsx`, `FastTabNavigator.tsx`, and launch covers)
//     to stretch modal backdrops, press-to-dismiss overlays, and retained
//     tab/drawer scene layers across 100% of their parent container.
// ============================================================================

// Side-effect import of `'react-native'` so TypeScript treats this `.d.ts` file as a module augmentation rather than a replacement module.
import 'react-native';

// Open the `'react-native'` module declaration to merge missing SDK 58 compatibility types into its root exports.
declare module 'react-native' {
  // Augment the `StyleSheet` namespace exported by `'react-native'`.
  export namespace StyleSheet {
    // Full-bleed absolute positioning preset (`{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }`) used for UI overlays and backdrops.
    export const absoluteFillObject: AbsoluteFillStyle;
  }

  // Re-declare the `InteractionManager` namespace removed from React Native 0.88's root `.d.ts` barrel.
  export namespace InteractionManager {
    // Schedules `task` (a callback function or `{ name, gen }` task descriptor) to run after all active animations/interactions have completed.
    export function runAfterInteractions(
      // Optional function callback or named promise-generator task object to run after interactions settle.
      task?: (() => any) | { name: string; gen: () => Promise<any> },
    ): {
      // Promise-like `.then(onfulfilled, onrejected)` chaining method on the returned cancellable task handle.
      then: (onfulfilled?: () => any, onrejected?: () => any) => Promise<any>;
      // Legacy `.done(...args)` completion helper on the returned task handle.
      done: (...args: any[]) => any;
      // Cancels the scheduled task if it has not yet started executing.
      cancel: () => void;
    };
    // Notifies `InteractionManager` that an animation or gesture interaction has started; returns an opaque numeric handle ID.
    export function createInteractionHandle(): number;
    // Notifies `InteractionManager` that the interaction identified by `handle` has finished, unblocking queued `runAfterInteractions` tasks.
    export function clearInteractionHandle(handle: number): void;
    // Configures a maximum wait time (`deadline` in milliseconds) after which queued tasks run even if an interaction handle is still open.
    export function setDeadline(deadline: number): void;
  }
}

