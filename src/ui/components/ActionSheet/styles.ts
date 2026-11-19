// =============================================================================
// FILE: src/ui/components/ActionSheet/styles.ts
//
// What this file does in the UI (in simple words):
// Defines every visual style (colors, spacing, borders, typography, and layout)
// for the bottom ActionSheet overlay in both Dark Mode (`GDark`) and Light Mode
// (`GLight`).
//
// It supports three visual UI presentations:
// 1. `default`          — Rounded top corners (16px), subtle top drag-handle bar,
//                         centered header with bottom divider, and standard rows.
// 2. `mt5Plain`         — MetaTrader 5 native-style flat rectangular bottom sheet
//                         (0px top radius, no drag handle, left-aligned title,
//                         47px rows, and clean white/dark surface).
// 3. `mt5TimeframeGrid` — 4-column button grid inside the sheet for picking chart
//                         timeframes (M1, M5, M15, H1, etc.).
//
// Performance optimization:
// Pre-builds and caches the standard Dark and Light StyleSheets at module load
// time (`DARK_ACTION_SHEET_STYLES` and `LIGHT_ACTION_SHEET_STYLES`) so opening
// or re-rendering an ActionSheet never allocates a new StyleSheet object.
// =============================================================================

// Import React Native's StyleSheet API to compile and register UI style rules.
import { StyleSheet } from 'react-native';

// Import the standard Dark (`GDark`) and Light (`GLight`) glass/theme color palettes.
import { GDark, GLight } from '../../theme/glass';

// Import the TypeScript type representing a theme color palette object.
import type { ThemeColors } from '../../theme/useTheme';

// Dark background hex color (#1E1E1E) used specifically for the MT5 timeframe grid sheet in dark mode.
const TIMEFRAME_ACTION_SHEET_DARK_BACKGROUND = '#1E1E1E';

// Minimum row height (60px) in the UI when an action button includes a secondary subtitle line below the main label.
export const ACTION_SHEET_SUBTITLE_ROW_MIN_HEIGHT = 60;

// Factory function that generates the complete ActionSheet UI StyleSheet for a given theme (`T`) and dark-mode flag (`isDark`).
function createActionSheetStyles(T: ThemeColors, isDark: boolean) {
  // Create and return the structured StyleSheet object for all ActionSheet UI elements.
  return StyleSheet.create({
    // Full-screen container layer that covers the entire app window above all tabs and screens.
    overlay: {
      // Stretch to fill top: 0, right: 0, bottom: 0, left: 0 of the parent screen.
      ...StyleSheet.absoluteFillObject,

      // Span 100% of the screen width.
      width: '100%',

      // Float above all normal screen content on iOS/Web using a very high zIndex.
      zIndex: 9999,

      // Float above all normal screen content on Android using a very high elevation.
      elevation: 9999,

      // Soft dim only — a heavy black veil read as a "shadow flash" on open.
      // A retained outer host must not own colored pixels. Its native opacity
      // can be driven outside React during fast handoffs, so keeping the scrim
      // here could expose a gray cover after the logical sheet is closed.
      backgroundColor: 'transparent',

      // Push the bottom sheet card to the bottom edge of the screen.
      justifyContent: 'flex-end',

      // Clip any child views (like offscreen slide animations) that extend outside the overlay bounds.
      overflow: 'hidden',
    },

    // Modifier for MT5-style sheets (`mt5Plain` / `mt5TimeframeGrid`) on the outer overlay container.
    overlayMt5Plain: {
      // MT5 keeps the sheet surface opaque while only the backdrop fades.
      // Leaving the backdrop color on the parent would fade the sheet too and
      // create a translucent, shrinking-looking ghost during dismissal.
      backgroundColor: 'transparent',
    },

    // Base positioning style for the tappable full-screen dim backdrop behind the sheet card.
    backdrop: {
      // Keep the backdrop behind the sheet host (`zIndex: 1`).
      zIndex: 0,

      // Disable Android drop shadow on the backdrop layer.
      elevation: 0,
    },

    // Dimmed background tint applied to the tappable backdrop in `default` presentation mode.
    backdropDefault: {
      // Soft dim only; a heavy black veil reads as a shadow flash on open.
      backgroundColor: isDark ? 'rgba(0,0,0,0.28)' : 'rgba(0,0,0,0.12)',
    },

    // Separate animated backdrop layer used for MT5 presentations so the dark scrim fades independently of the opaque sheet body.
    backdropMt5Plain: {
      // Sit at the back of the overlay stack behind the sheet card.
      zIndex: 0,

      // No Android elevation shadow on the scrim.
      elevation: 0,

      // Match overlay: light scrim, not a black full-screen shadow.
      backgroundColor: isDark ? 'rgba(0,0,0,0.28)' : 'rgba(0,0,0,0.12)',
    },

    // Wrapper view that holds the bottom-anchored sheet above the backdrop (`zIndex: 1`).
    sheetHost: {
      // Expand to fill available vertical space so `justifyContent: 'flex-end'` anchors the sheet at the bottom.
      flex: 1,

      // Span full screen width.
      width: '100%',

      // Align the sheet card against the bottom of the host area.
      justifyContent: 'flex-end',

      // Establish a local positioning context for child elements.
      position: 'relative',

      // Render above the `backdrop` (`zIndex: 0`).
      zIndex: 1,

      // No elevation here — Android elevation painted an extra drop-shadow
      // behind the sheet that looked like a second backdrop layer.
      elevation: 0,
    },

    // Animated wrapper around the visible sheet card that translates vertically during slide-up / slide-down animations.
    sheetContainer: {
      // Span the full width of the screen.
      width: '100%',

      // Keep the sheet card anchored to the bottom of the animated wrapper.
      justifyContent: 'flex-end',
    },

    // Main visible bottom-sheet card surface in `default` presentation mode.
    sheet: {
      // Span 100% of the screen width.
      width: '100%',

      // Round the top-left corner of the bottom sheet by 16px.
      borderTopLeftRadius: 16,

      // Round the top-right corner of the bottom sheet by 16px.
      borderTopRightRadius: 16,

      // Draw a subtle 1px top border along the upper edge of the sheet.
      borderTopWidth: 1,

      // Color the top border using the theme's standard divider/border token.
      borderColor: T.border,

      // Fill the sheet card background with the theme's elevated surface color (`glass2`).
      backgroundColor: T.glass2,

      // Clip inner rows and scroll content to the rounded top corners of the sheet.
      overflow: 'hidden',

      // Disable Android elevation shadow to prevent dark artifacts during fast animations.
      elevation: 0,

      // Disable iOS shadow opacity.
      shadowOpacity: 0,

      // Disable iOS shadow blur radius.
      shadowRadius: 0,

      // Zero out iOS shadow offset.
      shadowOffset: { width: 0, height: 0 },
    },

    // Visual overrides for the sheet card when `presentation="mt5Plain"` is active.
    sheetMt5Plain: {
      // Remove top-left rounding for a sharp, flat MT5 native top edge.
      borderTopLeftRadius: 0,

      // Remove top-right rounding for a sharp, flat MT5 native top edge.
      borderTopRightRadius: 0,

      // Remove the top border line in MT5 plain presentation.
      borderTopWidth: 0,

      // Make border color transparent.
      borderColor: 'transparent',

      // Use `T.glass2` in dark mode and pure white (`#FFFFFF`) in light mode to match MT5.
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',

      // Ensure no Android elevation shadow is drawn.
      elevation: 0,

      // Ensure no iOS shadow is drawn.
      shadowOpacity: 0,
    },

    // Surface background color override when `presentation="mt5TimeframeGrid"` is active.
    sheetTimeframeGrid: {
      // Use `#1E1E1E` in dark mode and `#FFFFFF` in light mode for the timeframe picker grid.
      backgroundColor: isDark ? TIMEFRAME_ACTION_SHEET_DARK_BACKGROUND : '#FFFFFF',
    },

    // Small pill-shaped grabber bar shown at the top center of `default` presentation sheets.
    handle: {
      // Center the pill horizontally inside the sheet header.
      alignSelf: 'center',

      // Leave 6px space above the pill from the top edge of the sheet.
      marginTop: 6,

      // Leave 4px space below the pill before the title or action list.
      marginBottom: 4,

      // Make the pill 36px wide.
      width: 36,

      // Make the pill 4px tall.
      height: 4,

      // Round the pill ends (half of 4px height = 2px radius).
      borderRadius: 2,

      // Color the grabber pill using the subtle theme border color.
      backgroundColor: T.border,
    },

    // Header container around the optional sheet title in `default` presentation mode.
    titleContainer: {
      // Lay out title text elements in a horizontal row.
      flexDirection: 'row',

      // Center the title horizontally by default.
      justifyContent: 'center',

      // Add 8px breathing room below the title text before the divider line.
      paddingBottom: 8,

      // Draw a 1px horizontal divider line underneath the title header.
      borderBottomWidth: 1,

      // Color the header divider line using the theme border color.
      borderBottomColor: T.border,

      // Add 8px vertical spacing below the header divider before the search bar or first row.
      marginBottom: 8,
    },

    // Header container overrides when `presentation` is `mt5Plain` or `mt5TimeframeGrid`.
    titleContainerMt5Plain: {
      // Left-align the header title just like native MetaTrader 5 bottom menus.
      justifyContent: 'flex-start',

      // Vertically center items within the title bar.
      alignItems: 'center',

      // Add 22px top padding above the MT5 title text.
      paddingTop: 22,

      // Add 20px bottom padding below the MT5 title text.
      paddingBottom: 20,

      // Align left/right edges with the 16px horizontal padding used on action rows.
      paddingHorizontal: 16,

      // Remove the bottom divider line in MT5 plain sheets.
      borderBottomWidth: 0,

      // Remove extra bottom margin so the first action row sits directly below the title padding.
      marginBottom: 0,
    },

    // Optional override when `titleAlign="center"` is passed to center an MT5 sheet's header row.
    titleContainerCentered: {
      // Center the title flex item horizontally.
      justifyContent: 'center',
    },

    // Wrapper style for two-part (`"Prefix: Suffix"`) titles in MT5 plain presentation.
    titleTextMt5Plain: {
      // Allow the combined title text to shrink and ellipsis instead of overflowing horizontally.
      flexShrink: 1,
    },

    // Text alignment override when `titleAlign="center"` is enabled.
    titleTextCentered: {
      // Center-align the title characters.
      textAlign: 'center',
    },

    // Default typography for the main sheet title (or the part before `": "` in a split title).
    titlePrefix: {
      // Small 12px caption-sized header text in default sheets.
      fontSize: 12,

      // Semi-bold weight so the header label stands out cleanly.
      fontWeight: '600',

      // Secondary/subdued text color from the active theme.
      color: T.textSub,

      // Center the title text by default.
      textAlign: 'center',
    },

    // Compact typography override for `titlePrefix` when `compactText={true}` is set.
    titlePrefixCompact: {
      // Slightly larger 13px font size for compact density sheets.
      fontSize: 13,

      // Fixed 18px line height for crisp vertical alignment.
      lineHeight: 18,

      // Medium font weight (500).
      fontWeight: '500',
    },

    // MT5 plain typography override for `titlePrefix` (e.g., symbol header or menu title).
    titlePrefixMt5Plain: {
      // 16px font size matching MetaTrader 5's native bottom sheet header.
      fontSize: 16,

      // 22px line height for comfortable reading.
      lineHeight: 22,

      // Regular (400) font weight matching MT5 Android headers.
      fontWeight: '400',

      // Subdued gray text color in both dark and light modes.
      color: isDark ? T.textSub : '#7A7D86',

      // Left-aligned header text by default in MT5 mode.
      textAlign: 'left',
    },

    // Default typography for the second part of a split title (after `": "`).
    titleSuffix: {
      // Match `titlePrefix` at 12px in default sheets.
      fontSize: 12,

      // Match `titlePrefix` with semi-bold (600) weight.
      fontWeight: '600',

      // Use the theme's secondary text color.
      color: T.textSub,

      // Center-aligned by default.
      textAlign: 'center',
    },

    // Compact typography override for `titleSuffix` when `compactText={true}` is set.
    titleSuffixCompact: {
      // 13px font size matching `titlePrefixCompact`.
      fontSize: 13,

      // 18px line height matching `titlePrefixCompact`.
      lineHeight: 18,

      // Medium (500) font weight.
      fontWeight: '500',
    },

    // MT5 plain typography override for `titleSuffix`.
    titleSuffixMt5Plain: {
      // 16px font size matching `titlePrefixMt5Plain`.
      fontSize: 16,

      // 22px line height matching `titlePrefixMt5Plain`.
      lineHeight: 22,

      // Regular (400) weight.
      fontWeight: '400',

      // Subdued gray text color (`T.textSub` in dark mode, `#7A7D86` in light mode).
      color: isDark ? T.textSub : '#7A7D86',

      // Left-aligned text.
      textAlign: 'left',
    },

    // Rounded input box rendered below the header when `searchable={true}` is enabled on the sheet.
    searchContainer: {
      // Lay out the magnifying-glass icon and the `TextInput` side by side in a row.
      flexDirection: 'row',

      // Vertically center the search icon and text input.
      alignItems: 'center',

      // Subtle recessed fill (`T.glass2` in dark mode, 3% black tint in light mode).
      backgroundColor: isDark ? T.glass2 : 'rgba(0,0,0,0.03)',

      // Inset the search box 16px from the left and right edges of the sheet.
      marginHorizontal: 16,

      // Leave 12px space below the search box before the action rows begin.
      marginBottom: 12,

      // Add 12px inner left/right padding inside the search box.
      paddingHorizontal: 12,

      // Default 40px height (dynamically scaled up in JSX if system `fontScale` is large).
      height: 40,

      // 8px rounded corners on the search input box.
      borderRadius: 8,

      // 1px border outline around the search box.
      borderWidth: 1,

      // Use the theme border color for the search box outline.
      borderColor: T.border,
    },

    // Style for the interactive `TextInput` inside `searchContainer`.
    searchInput: {
      // Expand to fill all remaining horizontal space next to the search icon.
      flex: 1,

      // Use the primary readable theme text color for typed characters.
      color: T.text,

      // 15px font size for comfortable typing and reading.
      fontSize: 15,

      // Fill 100% of the `searchContainer` height so the entire bar is tappable.
      height: '100%',
    },

    // Compact font override for the search input when `compactText={true}` is set.
    searchInputCompact: {
      // 13px font size for compact sheets.
      fontSize: 13,

      // Medium (500) weight.
      fontWeight: '500',
    },

    // Wrapper style applied to the ScrollView / FlatList / inline View that holds action rows.
    actionsScroll: {
      // Do not artificially expand when there are only a few rows (unless `actionsContentLarge` is applied).
      flexGrow: 0,

      // Allow the list container to shrink so it stays within `sheetMaxHeight` and scrolls properly.
      flexShrink: 1,
    },

    // Default inner content container style for the action rows list.
    actionsContent: {
      // No extra bottom padding by default (bottom safe-area is handled by the sheet container/spacer).
      paddingBottom: 0,
    },

    // Extra 8px bottom breathing room at the end of an MT5 plain action list.
    actionsContentMt5Plain: {
      // Add 8px bottom padding below the last MT5 row.
      paddingBottom: 8,
    },

    // Applied when a sheet has a minimum height floor (`sheetFloorMinHeight`) and does not need scrolling.
    actionsContentLarge: {
      // Allow the content container to fill the minimum detent floor height smoothly.
      flexGrow: 1,
    },

    // Base touchable row style for a single action item in `default` presentation mode.
    action: {
      // Standard 48px minimum tap target height for comfortable finger touch.
      minHeight: 48,

      // 16px left and right inner padding so icons and text align with the header/search bar.
      paddingHorizontal: 16,

      // Arrange row content horizontally.
      flexDirection: 'row',

      // Vertically center the icon and label block inside the row.
      alignItems: 'center',

      // Push any trailing elements to the far right edge.
      justifyContent: 'space-between',
    },

    // Row height/padding override when `presentation="mt5Plain"` is active.
    actionMt5Plain: {
      // 47px minimum row height matching MetaTrader 5's native menu row density.
      minHeight: 47,

      // 16px horizontal padding.
      paddingHorizontal: 16,
    },

    // Row height and vertical padding override when an action item includes a two-line `subtitle`.
    actionWithSubtitle: {
      // Increase minimum row height to 60px to fit both label and subtitle comfortably.
      minHeight: ACTION_SHEET_SUBTITLE_ROW_MIN_HEIGHT,

      // Add 8px top and bottom padding so two-line text never touches row edges.
      paddingVertical: 8,
    },

    // Inner row container that groups the optional leading icon and the text block on the left side.
    actionLeft: {
      // Take up all available horizontal space in the row.
      flex: 1,

      // Place the leading icon and text block side by side.
      flexDirection: 'row',

      // Center the icon vertically against single-line or two-line text.
      alignItems: 'center',

      // Allow flex children to shrink below their intrinsic content width so long text truncates/wraps instead of overflowing.
      minWidth: 0,
    },

    // Column wrapper around the primary `actionText` label and optional `actionSubtitle`.
    actionTextBlock: {
      // Fill the remaining row width beside the icon.
      flex: 1,

      // Required in Flexbox so `numberOfLines={1}` truncates with an ellipsis instead of pushing off screen.
      minWidth: 0,
    },

    // Fixed-width slot holding the optional leading icon (`action.icon`) on an action row.
    iconWrap: {
      // Reserve a consistent 24px width so all row labels start at the exact same horizontal x-offset.
      width: 24,

      // Leave 12px gap between the icon slot and the action text label.
      marginRight: 12,

      // Center the icon horizontally inside its 24px slot.
      alignItems: 'center',
    },

    // Subtle red background tint applied to destructive rows (`action.danger === true`) in `default` presentation.
    actionDanger: {
      // 5% translucent red background highlight in dark and light modes.
      backgroundColor: isDark ? 'rgba(255, 75, 66, 0.05)' : 'rgba(239, 68, 68, 0.05)',
    },

    // Visual press feedback style shown while the user's finger is holding down a row in `default` presentation.
    actionPressed: {
      // Slightly dim the row opacity while pressed (0.8 in dark mode, 0.6 in light mode).
      opacity: isDark ? 0.8 : 0.6,

      // Highlight the row surface with `T.glass3`.
      backgroundColor: T.glass3,
    },

    // Visual press feedback style shown while holding down a row in `mt5Plain` presentation.
    actionPressedMt5Plain: {
      // Keep full opacity and tint the row background (`T.glass3` in dark mode, `#F2F4F7` light gray in light mode).
      backgroundColor: isDark ? T.glass3 : '#F2F4F7',
    },

    // Default typography for an action row's main label (`action.label`).
    actionText: {
      // 17px native-style action sheet font size.
      fontSize: 17,

      // Medium (500) weight for clear legibility.
      fontWeight: '500',
    },

    // Compact typography override for an action row's main label when `compactText={true}` is set.
    actionTextCompact: {
      // 13px compact font size.
      fontSize: 13,

      // 18px line height.
      lineHeight: 18,

      // Medium (500) font weight.
      fontWeight: '500',
    },

    // MT5 plain typography override for an action row's main label.
    actionTextMt5Plain: {
      // 16px font size matching MetaTrader 5 menu items.
      fontSize: 16,

      // 22px line height.
      lineHeight: 22,

      // Regular (400) weight matching MT5 native menus.
      fontWeight: '400',
    },

    // Typography for the optional secondary line (`action.subtitle`) rendered below `actionText`.
    actionSubtitle: {
      // Add a 2px gap between the main label and the subtitle below it.
      marginTop: 2,

      // Smaller 12px font size for secondary metadata/descriptions.
      fontSize: 12,

      // Medium (500) weight.
      fontWeight: '500',

      // Muted theme text color so the primary label stays visually dominant.
      color: T.textMuted,
    },

    // Compact override for `actionSubtitle` when `compactText={true}` is set.
    actionSubtitleCompact: {
      // 13px font size in compact mode.
      fontSize: 13,

      // Medium (500) weight.
      fontWeight: '500',
    },

    // Standard text color for a normal enabled action row in `default` presentation.
    actionTextNormal: {
      // Primary theme text color in dark mode, deep slate (`#111827`) in light mode.
      color: isDark ? T.text : '#111827',
    },

    // Standard text color for a normal enabled action row in `mt5Plain` presentation.
    actionTextNormalMt5Plain: {
      // Crisp off-white (`#EEF1F5`) in dark mode, MT5 charcoal gray (`#4F535C`) in light mode.
      color: isDark ? '#EEF1F5' : '#4F535C',
    },

    // Brand blue text color token for selected state styling.
    actionTextSelected: {
      // Uses the trading buy/brand primary color.
      color: T.trading.buy.primary,
    },

    // Red text color applied when `action.danger === true` (e.g., Delete, Close All, Sign Out).
    actionTextDanger: {
      // Uses the trading sell/danger red primary color.
      color: T.trading.sell.primary,
    },

    // Row container opacity applied when an action is disabled (or already selected) in `default` presentation.
    actionDisabled: {
      // Dim the entire row to 40% opacity so it clearly looks non-interactive.
      opacity: 0.4,
    },

    // Row container opacity override when an action is disabled/selected in `mt5Plain` presentation.
    actionDisabledMt5Plain: {
      // Keep container opacity at 1 and rely on `actionTextDisabledMt5Plain` text color instead.
      opacity: 1,
    },

    // Text color applied to disabled, selected, or visually muted rows in `default` presentation.
    actionTextDisabled: {
      // Muted gray text color from the theme.
      color: T.textMuted,
    },

    // Text color applied to disabled, selected, or visually muted rows in `mt5Plain` presentation.
    actionTextDisabledMt5Plain: {
      // `T.textMuted` in dark mode, light silver-gray (`#CDD1D8`) in light mode to match MT5 disabled rows.
      color: isDark ? T.textMuted : '#CDD1D8',
    },

    // Flex-wrap container for the 4-column button grid when `presentation="mt5TimeframeGrid"` is active.
    timeframeGrid: {
      // Arrange timeframe pill buttons horizontally in rows.
      flexDirection: 'row',

      // Wrap pills onto new rows after every 4 buttons.
      flexWrap: 'wrap',

      // 8px horizontal and vertical gap between adjacent timeframe buttons.
      gap: 8,

      // 16px left and right outer padding inside the sheet.
      paddingHorizontal: 16,

      // 8px top padding above the first row of timeframe buttons.
      paddingTop: 8,

      // 8px bottom padding below the last row of timeframe buttons.
      paddingBottom: 8,
    },

    // Individual pill button style inside the 4-column `mt5TimeframeGrid` presentation.
    timeframeGridAction: {
      // Each button takes ~22.7% width so 4 buttons + three 8px gaps fit evenly across 100% width.
      flexBasis: '22.7%',

      // 40px button height matching ACTION_SHEET_TIMEFRAME_GRID_ROW_HEIGHT.
      minHeight: 40,

      // 8px rounded corners on each timeframe button.
      borderRadius: 8,

      // Center the timeframe label horizontally inside the button.
      alignItems: 'center',

      // Center the timeframe label vertically inside the button.
      justifyContent: 'center',

      // 1px border around each timeframe button.
      borderWidth: 1,

      // Subtle border color (`T.border` in dark mode, `#D7DBE2` in light mode).
      borderColor: isDark ? T.border : '#D7DBE2',

      // Subtle button fill (`T.glass2` in dark mode, `#F2F4F8` in light mode).
      backgroundColor: isDark ? T.glass2 : '#F2F4F8',
    },

    // Pressed state background override while tapping a timeframe grid button.
    timeframeGridActionPressed: {
      // Slightly darker/shifted surface fill while finger is down.
      backgroundColor: isDark ? T.glass1 : '#E9EDF3',
    },

    // Highlighted border and blue tint fill for the currently active timeframe button (`action.selected === true`).
    timeframeGridActionSelected: {
      // Accent blue border around the active timeframe pill.
      borderColor: isDark ? T.accent : '#2563EB',

      // Translucent blue background fill so the active timeframe stands out immediately.
      backgroundColor: isDark ? 'rgba(52, 125, 255, 0.22)' : 'rgba(37, 99, 235, 0.12)',
    },

    // Opacity reduction for explicitly disabled timeframe buttons (`action.disabled === true`).
    timeframeGridActionDisabled: {
      // Dim disabled timeframe buttons to 45% opacity.
      opacity: 0.45,
    },

    // Typography for the timeframe code label (e.g., "M1", "H1", "D1") inside each grid button.
    timeframeGridText: {
      // Primary text color in dark mode, charcoal (`#4F535C`) in light mode.
      color: isDark ? T.text : '#4F535C',

      // 13px compact font size.
      fontSize: 13,

      // 18px line height.
      lineHeight: 18,

      // Medium (500) weight.
      fontWeight: '500',

      // Center-align the timeframe label text.
      textAlign: 'center',
    },

    // Blue text color override for the currently selected timeframe button.
    timeframeGridTextSelected: {
      // Match the selected button's accent blue border color.
      color: isDark ? T.accent : '#2563EB',
    },

    // Muted text color override for disabled timeframe buttons.
    timeframeGridTextDisabled: {
      // Dim gray text color when disabled.
      color: isDark ? T.textMuted : '#AEB4BF',
    },
  });
}

// Pre-compute and cache the standard Dark Mode StyleSheet once at module initialization.
const DARK_ACTION_SHEET_STYLES = createActionSheetStyles(GDark, true);

// Pre-compute and cache the standard Light Mode StyleSheet once at module initialization.
const LIGHT_ACTION_SHEET_STYLES = createActionSheetStyles(GLight, false);

// Returns the cached Dark or Light StyleSheet (or builds a custom one if a non-standard palette `T` is passed).
export function makeActionSheetStyles(T: ThemeColors, isDark: boolean) {
  // Fast path for standard Dark Mode: return the pre-allocated dark StyleSheet.
  if (T === GDark && isDark) return DARK_ACTION_SHEET_STYLES;

  // Fast path for standard Light Mode: return the pre-allocated light StyleSheet.
  if (T === GLight && !isDark) return LIGHT_ACTION_SHEET_STYLES;

  // Fallback for custom theme palettes: create a fresh StyleSheet.
  return createActionSheetStyles(T, isDark);
}
