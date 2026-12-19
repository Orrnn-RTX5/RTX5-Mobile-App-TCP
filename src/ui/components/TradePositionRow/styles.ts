// =============================================================================
// FILE: src/ui/components/TradePositionRow/styles.ts
//
// What this file does in the UI (in simple words):
// Defines the complete React Native StyleSheet (`tradePositionRowStyles`) for an
// Open Position card on the Trade screen, organized into 4 visual regions:
//
// 1. Card Shell & Elevation (`row`, `rowPressed`, `shadowLight`, `shadowDark`):
//    Rounded 16px card with 1px border, outer list spacing, subtle press-opacity
//    feedback, and theme-appropriate drop shadows.
// 2. Collapsed Position Summary (`headerRow`, `leftCol`, `symbolLine`, `ticketId`,
//    `symbol`, `sideBadge`, `sideText`, `volume`, `priceLeft`, `price`, `arrow`,
//    `rightCol`, `pnl`, `dateRight`, `slTpRow`, `slTpBadge`, `slTpText`):
//    Left column stacks `#ticketId`, `SYMBOL + buy/sell badge + volume`, and
//    `openPrice -> livePrice` along one shared left edge; right column stacks
//    live tabular P/L and open timestamp; bottom pill row shows active SL/TP.
// 3. Expanded Details Grid (`expandedSection`, `detailGrid`, `detailGridLast`,
//    `detailCell`, `modifyActionCell`, `detailLabel`, `detailValue`, `limitsPill`):
//    Revealed on tap; lays out two rows for `Modify Position`, `OPEN`, `Swap`,
//    `Commission`, and `Ticket`.
// 4. Swipe-to-Reveal Action Drawer (`overlayMenu`, `actionBtnContainer`,
//    `actionBtnPressable`, `actionBtn`, `actionBtnPressed`, `actionBtnDisabled`):
//    270px right-anchored overlay holding up to six 44x44px touch targets with
//    38x38px circular icon buttons inside.
// =============================================================================

// Import React Native's StyleSheet API to compile static UI styles.
import { StyleSheet } from 'react-native';

// Import shared spacing and global typography tokens from the design system.
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, TABULAR_NUMS, TEXT_METRICS, TYPE, spacing } from '../../theme/index';

// Compiled StyleSheet shared by `TradePositionRow.tsx` and `OverlayActions.tsx`.
export const tradePositionRowStyles = StyleSheet.create({
  // Outer rounded card container for each open position in the Trade list.
  row: {
    // Horizontal margin on left and right so the card sits inset from screen edges.
    marginHorizontal: spacing.md,

    // Vertical gap separating this card from the card above it.
    marginTop: spacing.sm,

    // 12px top inner padding inside the card.
    paddingTop: 12,

    // 10px bottom inner padding inside the card.
    paddingBottom: 10,

    // Horizontal inner padding on left and right of card content.
    paddingHorizontal: spacing.md,

    // Smooth 16px rounded corners on the position card.
    borderRadius: 16,

    // 1px perimeter border around the card (colored dynamically via theme tokens).
    borderWidth: 1,
  },

  // Press feedback kept at full opacity (1) with no scale transform or shadow
  // so tapping a card to expand/collapse never flashes a dark shadow box.
  rowPressed: {
    // Keep full 100% opacity when pressed so no shadow/dimming artifact appears on tap.
    opacity: 1,
  },

  // Zeroed shadow preset for Light Mode so tapping or expanding a card never renders a shadow artifact.
  shadowLight: {
    // Transparent shadow color so no halo appears around the card.
    shadowColor: 'transparent',

    // Zero shadow offset.
    shadowOffset: { width: 0, height: 0 },

    // Zero shadow opacity on iOS.
    shadowOpacity: 0,

    // Zero blur radius on iOS.
    shadowRadius: 0,

    // Zero elevation on Android so LayoutAnimation expand/collapse never draws an elevation shadow polygon.
    elevation: 0,
  },

  // Zeroed shadow preset for Dark Mode so tapping or expanding a card never renders a shadow artifact.
  shadowDark: {
    // Transparent shadow color so no dark halo appears around the card.
    shadowColor: 'transparent',

    // Zero shadow offset.
    shadowOffset: { width: 0, height: 0 },

    // Zero shadow opacity on iOS.
    shadowOpacity: 0,

    // Zero blur radius on iOS.
    shadowRadius: 0,

    // Zero elevation on Android so LayoutAnimation expand/collapse never draws an elevation shadow polygon.
    elevation: 0,
  },

  // Full-width pressable body area wrapping the collapsed summary content.
  body: {
    // Span 100% of the card's inner width.
    width: '100%',
  },

  // Top two-column row placing `leftCol` (symbol/prices) opposite `rightCol` (P/L & timestamp).
  headerRow: {
    // Lay out left and right columns side by side horizontally.
    flexDirection: 'row',

    // Push left column to the start and right column to the far right edge.
    justifyContent: 'space-between',

    // Align both columns to their top edges.
    alignItems: 'flex-start',

    // Keep at least 8px horizontal clearance between left and right columns.
    gap: 8,
  },

  // Vertical stack: ticket, symbol row, open-price row — same left edge (x).
  leftCol: {
    // Take remaining horizontal space to the left of the P/L column.
    flex: 1,

    // Allow text children to shrink and ellipsize instead of overflowing flex bounds.
    minWidth: 0,

    // Align ticket ID, symbol row, and price row along the exact same left x-coordinate.
    alignItems: 'flex-start',

    // 4px vertical spacing between the stacked left-column lines.
    gap: 4,
  },

  // Horizontal line containing `SYMBOL`, the colored `buy`/`sell` badge, and lot `volume`.
  symbolLine: {
    // Lay out symbol, side badge, and volume horizontally.
    flexDirection: 'row',

    // Vertically center the badge and volume text against the 16px symbol text.
    alignItems: 'center',

    // 6px horizontal gap between symbol, side badge, and volume.
    gap: 6,

    // Allow long symbol names to truncate cleanly inside flex layout.
    minWidth: 0,

    // No extra left padding — starts at the same x as ticketId and open price.
    alignSelf: 'stretch',
  },

  // Muted `#ticketId` label rendered at the top of the left column.
  ticketId: {
    // Compact 11px regular weight for subtle position ticket metadata.
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    letterSpacing: LETTER_SPACING.normal,
    ...TEXT_METRICS,
    textAlign: 'left',
  },

  // Primary instrument symbol text (e.g., "EURUSD", "BTCUSD").
  symbol: {
    ...TYPE.symbol,
    textTransform: 'uppercase',
    flexShrink: 1,
  },

  // Colored pill container for the position side (`buy` in blue tint, `sell` in red tint).
  sideBadge: {
    // Subtle 3px rounded corners on the side badge.
    borderRadius: 3,

    // 6px left/right padding inside the pill.
    paddingHorizontal: 6,

    // 2px top/bottom padding inside the pill.
    paddingVertical: 2,

    // Never shrink or clip the `buy` / `sell` badge.
    flexShrink: 0,
  },

  // Label text inside `sideBadge` ("buy" or "sell").
  sideText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    textTransform: 'lowercase',
    letterSpacing: LETTER_SPACING.normal,
    ...TEXT_METRICS,
  },

  // Position lot size text (e.g., "0.10") shown next to the `buy`/`sell` badge.
  volume: {
    ...TYPE.dataValue,
    flexShrink: 0,
  },

  // Live floating Profit/Loss readout on the top-right of the card (e.g., "+12.50 USD").
  pnl: {
    minWidth: 110,
    maxWidth: 140,
    textAlign: 'right',
    ...TYPE.price,
  },

  // Optional standalone price row layout helper.
  priceRow: {
    // 8px top margin.
    marginTop: 8,

    // Horizontal flex direction.
    flexDirection: 'row',

    // Vertically center price items.
    alignItems: 'center',

    // Space items between left and right edges.
    justifyContent: 'space-between',
  },

  // Horizontal row inside `leftCol` displaying `openPrice -> livePrice`.
  priceLeft: {
    // Lay out open price, forward arrow icon, and live price in a horizontal line.
    flexDirection: 'row',

    // Vertically center the arrow icon between the two prices.
    alignItems: 'center',

    // 3px gap between price text and arrow.
    gap: 3,

    // Allow shrinking within the left column bounds.
    minWidth: 0,

    // Same left edge as ticketId / symbolLine.
    alignSelf: 'stretch',
  },

  // Typography for both `openPrice` and `livePrice` in the `openPrice -> livePrice` line.
  // Allow controlled shrinking on 320pt Display Zoom / narrow SE screens so long BTCUSD prices
  // never collide with the right-hand P/L column.
  price: {
    ...TYPE.dataValue,
    flexShrink: 1,
  },

  // Spacing for the `->` (`arrow-forward-outline`) icon between open price and live price.
  arrow: {
    // 2px extra breathing room on left and right of the arrow icon.
    marginHorizontal: 2,

    // Never shrink the arrow icon.
    flexShrink: 0,
  },

  // Broker open timestamp displayed below the P/L value in the right column.
  dateRight: {
    ...TYPE.caption,
    textAlign: 'right',
    fontVariant: TABULAR_NUMS,
    marginTop: 4,
  },

  // Right-hand column container holding live P/L on top and broker open time below.
  rightCol: {
    // Right-align all children (`pnl` and `dateRight`).
    alignItems: 'flex-end',

    // Pack children at the top of the column.
    justifyContent: 'flex-start',

    // Never allow the P/L column to be crushed by long left-column text.
    flexShrink: 0,
  },

  // Optional inline row below the header showing active `SL` and `TP` badges when set.
  slTpRow: {
    // Place SL and TP pills side by side horizontally, wrapping cleanly on narrow screens or large fontScale.
    flexDirection: 'row',
    flexWrap: 'wrap',

    // Vertically center the pills.
    alignItems: 'center',

    // Pack pills starting from the left edge.
    justifyContent: 'flex-start',

    // 16px horizontal and 6px vertical separation between the SL badge and TP badge.
    columnGap: 16,
    rowGap: 6,

    // 8px space below the main header row.
    marginTop: 8,

    // 8px space below the subtle top divider line.
    paddingTop: 8,

    // 1px hairline divider separating the SL/TP bar from the main row above.
    borderTopWidth: 1,

    // Faint neutral translucent divider color.
    borderTopColor: 'rgba(150,150,150,0.1)',
  },

  // Subtle rounded pill container for an individual inline `SL` or `TP` readout.
  slTpBadge: {
    // 2px top/bottom padding inside the badge.
    paddingVertical: 2,

    // 4px left/right padding inside the badge.
    paddingHorizontal: 4,

    // 4px rounded corners.
    borderRadius: 4,

    // Very subtle 5% neutral gray tint fill.
    backgroundColor: 'rgba(150,150,150,0.05)',
  },

  // Typography for the inline `SL <price>` and `TP <price>` pill labels.
  slTpText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    letterSpacing: LETTER_SPACING.normal,
    ...TEXT_METRICS,
  },

  /* ── Expanded Details ── */
  // Wrapper revealed below the summary when the user taps the card to expand details.
  expandedSection: {
    // 12px margin separating the expanded section from the collapsed summary above.
    marginTop: 12,

    // 12px padding below the top divider line.
    paddingTop: 12,

    // 1px top border separating the expanded details grid from the summary header.
    borderTopWidth: 1,
  },

  // Single 2-column horizontal row inside the expanded details section (2 rows total).
  detailGrid: {
    // Lay out the 2 detail cells side by side horizontally.
    flexDirection: 'row',

    // Horizontal spacing separating the 2 columns so values never collide.
    gap: 12,

    // 8px vertical spacing below each 2-column grid row.
    marginBottom: 8,
  },

  // Removes trailing bottom margin on the final row of the expanded details grid.
  detailGridLast: {
    marginBottom: 0,
  },

  // Individual column cell inside `detailGrid` (each takes 1/2 of the row width).
  detailCell: {
    // Equal 1/2 width share across the 2 columns.
    flex: 1,

    // Allow text children to shrink cleanly inside flex columns.
    minWidth: 0,
  },

  // Cell 1 wrapper hosting the Modify Position action pill aligned cleanly against Cell 2 (OPEN).
  modifyActionCell: {
    flex: 1.25,
    justifyContent: 'center',
  },

  // Uppercase muted caption above each expanded metric (e.g., "OPEN", "SWAP", "COMMISSION", "TICKET").
  detailLabel: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.caps,
    textTransform: 'uppercase',
    ...TEXT_METRICS,
    marginBottom: 2,
  },

  // Primary value text inside each expanded detail cell.
  detailValue: {
    ...TYPE.dataValue,
  },

  // Institutional Modify Position inline action inside the expanded details row (background-free).
  limitsPill: {
    // Lay out edit icon, action label, and chevron icon side by side.
    flexDirection: 'row',

    // Vertically center icons and text inside the inline action.
    alignItems: 'center',

    // Comfortable tap target height while staying crisp inside the expanded row.
    minHeight: 34,

    // Let the inline action shrink inside its cell on narrow phones or large fontScale.
    flexShrink: 1,

    // Never let the inline action grow wider than its detail cell.
    maxWidth: '100%',

    // Hug content width on the left edge of the cell.
    alignSelf: 'flex-start',

    // 5px gap between icon, label, and trailing chevron.
    gap: 5,

    // Clean, background-free inline accent action (zero fill box or border).
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderRadius: 0,
    paddingHorizontal: 0,
    paddingVertical: 4,
  },

  // iPhone plain-mode refinements for the Modify Position inline action.
  limitsPillPlain: {
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderRadius: 0,
    paddingHorizontal: 0,
    paddingVertical: 4,
  },

  // Action label inside `limitsPill`: bold institutional legibility with safe single-line shrink.
  limitsPillText: {
    flexShrink: 1,
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.normal,
    ...TEXT_METRICS,
  },

  // Plain-mode typography for the Modify Position pill label on iOS.
  limitsPillTextPlain: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.subtle,
  },

  // Leading edit and trailing chevron icons inside `limitsPill`.
  limitsPillIcon: {
    // Never shrink or clip pill icons.
    flexShrink: 0,
  },

  // Optional badge style for modification indicators inside the expanded section.
  modBadge: {
    // Horizontal layout for icon + label.
    flexDirection: 'row',

    // Vertically center badge content.
    alignItems: 'center',

    // 6px gap between icon and text.
    gap: 6,

    // 5px vertical padding.
    paddingVertical: 5,

    // 8px horizontal padding.
    paddingHorizontal: 8,

    // 6px rounded corners.
    borderRadius: 6,

    // Subtle 8% neutral gray fill.
    backgroundColor: 'rgba(150,150,150,0.08)',

    // Hug content width on the left edge.
    alignSelf: 'flex-start',

    // 1px border around the badge.
    borderWidth: 1,

    // Subtle 20% gray border color.
    borderColor: 'rgba(150,150,150,0.2)',

    // 2px top margin.
    marginTop: 2,
  },

  // Icon style inside `modBadge`.
  modBadgeIcon: {
    fontSize: FONT_SIZE.sm,
    color: 'rgba(150,150,150,0.8)',
  },

  // Absolute-positioned right-hand swipe drawer container (`OverlayActions`).
  overlayMenu: {
    // Float over the right side of the card inside the clipping wrapper.
    position: 'absolute',

    // Stretch from the top edge of the card.
    top: 0,

    // Stretch to the bottom edge of the card.
    bottom: 0,

    // Anchor to the right edge of the card (`translateX` slides it in and out).
    right: 0,

    // Measured drawer width supplied dynamically via `overlayStyle` (clamped safely to card width on narrow/split screens).
    minWidth: 160,
    maxWidth: '100%',

    // Lay out circular action buttons in a horizontal row.
    flexDirection: 'row',

    // Center the buttons vertically within the card height.
    alignItems: 'center',

    // Pack buttons starting from the left edge of the drawer.
    justifyContent: 'flex-start',

    // 4px inner clearance after the left divider border.
    paddingLeft: 4,

    // 1px vertical border on the left edge of the swipe drawer.
    borderLeftWidth: 1,

    // Zero shadow overhead on both iOS and Android (drawer has borderLeftWidth: 1);
    // avoids 7 hardware shadow casters per open position row on Android RenderThread.
    shadowColor: '#000',
    shadowOffset: { width: -4, height: 0 },
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,

    // Stack above the card body and expanded details section.
    zIndex: 100,
  },

  // Outer 44x44px touch target box for each button in the swipe drawer.
  actionBtnContainer: {
    // Six non-overlapping 44px targets fit within the existing swipe drawer.
    width: 44,
    height: 44,
    marginLeft: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Circular clip radius on the 44x44px pressable touch container.
  actionBtnPressable: {
    borderRadius: 24,
  },

  // Inner visible 38x38px circular button badge centered inside `actionBtnContainer`.
  actionBtn: {
    width: 38,
    height: 38,

    // Half of 38px (19px) to form a perfect circle.
    borderRadius: 19,

    // Center the Ionicons glyph horizontally.
    alignItems: 'center',

    // Center the Ionicons glyph vertically.
    justifyContent: 'center',

    // 1px circular border around the button.
    borderWidth: 1,

    // Zero shadow rasterization overhead on both iOS and Android (button has borderWidth: 1).
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },

  // Visual press feedback applied to a drawer button while the user's finger is down.
  actionBtnPressed: {
    // Dim button to 82% opacity while pressed (no scale shrink artifact during swipe-back).
    opacity: 0.82,
  },

  // Visual disabled state applied to all drawer buttons during the 320ms post-action lock window.
  actionBtnDisabled: {
    // Dim disabled buttons to 55% opacity so the user sees actions are temporarily locked.
    opacity: 0.55,
  },

  // ---------------------------------------------------------------------------
  // iPhone plain look (used by the iOS Trade screen; Android never applies these).
  // The row is drawn straight on the app background: no card, no border, no rounding.
  // Each style here is added on top of the card style with the same base name.
  // ---------------------------------------------------------------------------

  // The row itself: full width, no card shell, airy Apple HIG list rhythm.
  rowPlain: {
    marginHorizontal: 0,
    marginTop: 0,
    paddingTop: 10,
    paddingBottom: 10,
    paddingHorizontal: 16,
    borderRadius: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
  },

  // Symbol line and price line on the left, the profit/loss centered on the right.
  headerRowPlain: {
    alignItems: 'center',
  },

  leftColPlain: {
    gap: 3,
  },

  symbolLinePlain: {
    gap: 5,
  },

  // Primary left anchor ("XAUUSD"): refined SF Pro Semibold without bold-wall weight.
  symbolPlain: {
    fontSize: FONT_SIZE.lg,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.title,
  },

  // "buy 0.10" / "sell 0.10" as clean semantic inline text, without the tinted pill.
  sideBadgePlain: {
    paddingHorizontal: 0,
    paddingVertical: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
  },

  sideTextPlain: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.subtle,
  },

  volumePlain: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },

  // Secondary price progression ("3598.58 -> 3672.51") in crisp tabular regular weight.
  pricePlain: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.regular,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },

  // Right-aligned P/L focal anchor: disciplined institutional scale matching Quotes prices.
  pnlPlain: {
    minWidth: 0,
    maxWidth: 200,
    fontSize: FONT_SIZE.xl,
    lineHeight: LINE_HEIGHT.xl,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.heading,
    fontVariant: TABULAR_NUMS,
  },

  slTpTextPlain: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },

  detailLabelPlain: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.caps,
  },

  detailValuePlain: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },
});
