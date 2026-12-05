// =============================================================================
// FILE: app/+native-intent.ts
//
// WHAT THIS FILE DOES:
//   Redirects cold-boot native root URLs (`'/'`, `'/index'`, `'rtx5:///'`,
//   `'exp://.../'`) straight to `'/quotes'` BEFORE Expo Router constructs its
//   initial navigation state.
//
// WHY THIS MAKES LAUNCH FASTER:
//   Eliminates mounting `app/index.tsx` -> `<Redirect href="/quotes" />` ->
//   waiting for a post-commit effect -> tearing down `index` -> mounting `(tabs)`.
//   `<Stack>` lands directly on `/(tabs)/quotes` on Render 1 so Quotes paints
//   and lifts the X5 startup splash with zero extra navigation hop.
//   Non-root deep links (e.g. `rtx5:///chart`, `rtx5:///trade/order-ticket`)
//   pass through untouched.
// =============================================================================

export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string {
  if (!initial) {
    return path;
  }

  const trimmed = typeof path === 'string' ? path.trim() : '';
  if (
    !trimmed ||
    trimmed === '/' ||
    trimmed === '/index' ||
    /^[a-z][a-z0-9+.-]*:\/\/\/?$/i.test(trimmed) ||
    /^exps?:\/\/[^/?#]+(?:\/(?:--\/?)?)?$/i.test(trimmed)
  ) {
    return '/quotes';
  }

  return path;
}
