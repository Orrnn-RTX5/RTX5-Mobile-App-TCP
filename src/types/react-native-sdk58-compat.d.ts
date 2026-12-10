// ============================================================================
// FILE: src/types/react-native-sdk58-compat.d.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Augments the `'react-native'` TypeScript module declaration to restore
//   `StyleSheet.absoluteFillObject` when `"customConditions": ["react-native",
//   "react-native-legacy-deep-imports"]` is enabled in `tsconfig.json`.
//   NOTE: Do NOT re-declare `InteractionManager` here — React Native 0.88
//   removed `InteractionManager` at runtime (`undefined` in release builds),
//   so any import must fail typecheck immediately instead of crashing at runtime.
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
}

