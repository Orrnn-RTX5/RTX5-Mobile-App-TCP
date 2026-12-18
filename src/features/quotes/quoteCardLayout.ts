// =============================================================================
// FILE: quoteCardLayout.ts
//
// What this file does:
// Works out the sizes for one row ("card") in the Quotes list (watchlist): how wide the symbol
// column and the two price columns (bid = sell price, ask = buy price) should be, and how much
// padding to use.
//
// On narrow phones, or when the user has a large system font, the two prices may not fit next to
// the symbol name. Then the layout is "stacked": the prices go on their own line below the symbol
// and share the full width.
//
// Used by: the Quotes screen when it draws each row.
// =============================================================================

// Returns the sizes for a quote row, given the screen width (in dp, screen points) and the user's
// font size setting (1 = normal).
/** Geometry for the watchlist's symbol column and two bounded price columns. */
export function resolveQuoteCardLayout(availableWidth: number, fontScale = 1) {
  // Guard against bad input: the width is at least 1, and the font scale is at least 1 (smaller
  // fonts are treated as normal size).
  const width = Number.isFinite(availableWidth) ? Math.max(1, availableWidth) : 1;
  const textScale = Number.isFinite(fontScale) ? Math.max(1, fontScale) : 1;

  // "Compact" mode for small screens or big fonts: less padding and smaller gaps.
  const compact = width / textScale < 360;
  const horizontalPadding = compact ? 12 : 16;

  // The space left inside the card: screen width minus the list's side margins (16 + 16), the card
  // border (1 + 1) and the card's own padding on both sides.
  // The list has 16dp gutters and each card has a 1dp border.
  const contentWidth = Math.max(1, width - 32 - 2 - horizontalPadding * 2);

  // Gap between the symbol column and the prices, and gap between the two prices.
  const columnGap = 8;
  const priceGap = compact ? 8 : 12;

  // The smallest useful widths for the symbol and for each price. They grow smoothly with
  // font scale: linear glyph width plus quadratic optical/tracking overhead above 1.0x so
  // enlarged tabular numerals stack cleanly before colliding without any threshold step jump.
  const minimumSymbolWidth = 100 * textScale;
  const extraScale = Math.max(0, textScale - 1);
  const minimumPriceWidth = 64 * textScale + 150 * extraScale * extraScale;

  // If everything does not fit on one line, put the prices below the symbol.
  const stacked = contentWidth < minimumSymbolWidth + minimumPriceWidth * 2 + columnGap + priceGap;

  // Width of each price column. Stacked: each price takes half of the full width. Side by side:
  // each price gets an equal share of what is left after the symbol column, up to 88pt
  // (scaled by font size) so 8-9 char BTCUSD/XAUUSD prices fit cleanly across all iPhone/Android
  // sizes without needing per-tick CoreText binary-search shrinking.
  const priceColumnWidth = stacked
    ? Math.max(1, (contentWidth - priceGap) / 2)
    : Math.min(84 * textScale, (contentWidth - minimumSymbolWidth - columnGap - priceGap) / 2);

  // Give back all the sizes so the row can use them in its styles.
  return { compact, stacked, horizontalPadding, contentWidth, columnGap, priceGap, priceColumnWidth };
}

/**
 * The shape of the result above, so other files can type it without repeating the fields.
 */
export type QuoteCardLayout = ReturnType<typeof resolveQuoteCardLayout>;
