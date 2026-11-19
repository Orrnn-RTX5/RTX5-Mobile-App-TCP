// =============================================================================
// FILE: src/dev/devRefreshKey.ts
//
// WHAT THIS FILE DOES
//   Makes "refresh keys" for development. A refresh key is a short text that
//   changes when some source content changes.
//
// WHY WE NEED IT
//   React uses a component's "key" to know if it is still the same component.
//   When the key changes, React throws the old component away and builds a
//   new one.
//   The chart is drawn inside a WebView (a small web browser inside the app)
//   from a big HTML text called CH_HTML. When a developer edits that HTML and
//   the app hot-reloads (loads the changed code without a restart), the
//   WebView would keep showing the OLD page. With a key that changes when the
//   HTML changes, the WebView is rebuilt and loads the NEW page.
//
// WHO USES IT
//   - ChartScreen.native.tsx, scope 'chart-native-webview'
//   - LiveChartPreview.native.tsx, scope 'chart-preview-webview'
//   Both call:
//     getDevRefreshKey(scope, __DEV__ ? hashDevRefreshSource(CH_HTML) : '')
//   and use the result as the React "key" of their WebView.
//
// IN RELEASE BUILDS
//   getDevRefreshKey() just returns the scope text. It never changes, so
//   nothing is rebuilt.
// =============================================================================

// true only in a development build. __DEV__ is a global flag that React Native
// sets to true in development and to false in release builds. The "typeof"
// check avoids a crash where __DEV__ does not exist at all (for example in
// Node tests, where this becomes false).
const DEV_ENABLED = typeof __DEV__ !== 'undefined' && __DEV__;

// What we remember for every scope. (A scope is just a fixed name, like
// 'chart-native-webview'.)
type RefreshRegistry = {
  // A counter for each scope. It goes up by 1 every time the content changes.
  epochs: Record<string, number>;

  // The last content signature (hash) we saw, for each scope.
  signatures: Record<string, string>;
};

// The type of globalThis (the one global object shared by all code), plus
// our own optional property. This tells TypeScript that globalThis may carry
// __RTX5_DEV_REFRESH_REGISTRY__.
type GlobalWithRefreshRegistry = typeof globalThis & {
  __RTX5_DEV_REFRESH_REGISTRY__?: RefreshRegistry;
};

// Gives back the shared registry, and creates it the first time.
// Why globalThis: when a file is hot-reloaded, its normal variables start
// fresh and would forget everything. A value stored on globalThis survives
// the reload, so we still know the last signature and counter.
function getRefreshRegistry(): RefreshRegistry {
  // Look at globalThis as our extended type, so we can read our property.
  const scope = globalThis as GlobalWithRefreshRegistry;

  // First call ever: nothing stored yet, so create an empty registry.
  if (!scope.__RTX5_DEV_REFRESH_REGISTRY__) {
    scope.__RTX5_DEV_REFRESH_REGISTRY__ = {
      epochs: {},
      signatures: {},
    };
  }

  // Give back the registry (the old one, or the one just created).
  return scope.__RTX5_DEV_REFRESH_REGISTRY__;
}

/**
 * Turns any text into a short fingerprint (a "hash"), for example "1x9k3a".
 * The same text always gives the same hash. A different text (almost always)
 * gives a different hash.
 * It uses the well-known FNV-1a 32-bit method. That is fast and good enough
 * to notice changes. It is NOT meant for security.
 */
export function hashDevRefreshSource(source: string): string {
  // The FNV-1a starting number (called the "offset basis" by the method).
  let hash = 2166136261;

  // Go through the text one character at a time.
  for (let index = 0; index < source.length; index += 1) {
    // Mix the character's number code into the hash with XOR (the ^ operator).
    hash ^= source.charCodeAt(index);

    // Multiply by the FNV prime number 16777619. Math.imul multiplies the way
    // a 32-bit computer does (it drops what does not fit), which FNV-1a needs.
    hash = Math.imul(hash, 16777619);
  }

  // ">>> 0" turns the result into a positive (unsigned) whole number.
  // toString(36) writes that number with the digits 0-9 and letters a-z,
  // which makes it short.
  return (hash >>> 0).toString(36);
}

/**
 * Gives back a key like 'chart-native-webview-3'.
 * - scope: a fixed name for the thing that may need to be rebuilt.
 * - signature: a hash of its source content (from hashDevRefreshSource).
 * In development, the number at the end goes up every time the signature
 * changes, so the key changes and React rebuilds the component.
 * In release builds it just gives back the scope, which never changes.
 */
export function getDevRefreshKey(scope: string, signature: string): string {
  // Release build (or a Node test): no hot reload, so a fixed key is enough.
  if (!DEV_ENABLED) {
    return scope;
  }

  // Development: get the shared memory that survives hot reloads.
  const registry = getRefreshRegistry();

  // Is this a new signature for this scope? (First time, or content changed.)
  if (registry.signatures[scope] !== signature) {
    // Remember the new signature.
    registry.signatures[scope] = signature;

    // Raise the counter by 1. "?? 0" starts from 0 when there is no counter yet.
    registry.epochs[scope] = (registry.epochs[scope] ?? 0) + 1;
  }

  // Build the key from the scope and the counter, for example 'chart-native-webview-2'.
  return `${scope}-${registry.epochs[scope]}`;
}
