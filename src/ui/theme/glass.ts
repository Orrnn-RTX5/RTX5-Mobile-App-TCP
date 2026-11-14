// =============================================================================
// FILE: src/ui/theme/glass.ts
//
// What this file does in the UI (in simple words):
// Defines the complete visual design token system for the entire trading app in
// both Dark Mode (`GDark`) and Light Mode (`GLight`).
//
// How the UI uses these tokens:
// 1. Surfaces & Backgrounds (`bg`, `bgRoot`, `bgSecondary`, `glass1`..`glass3`, `inputBg`):
//    Colors the main screen canvas, elevated cards, modal dialogs, inputs, and
//    press-state highlights.
// 2. Borders (`border`, `borderSubtle`, `borderMedium`, `borderHi`, `borderHover`, `borderZinc`):
//    Draws 1px card outlines, hairline list row dividers, and active focus rings.
// 3. Typography Colors (`text`, `textSub`, `textMuted`, `textDimmed`, `textFaint`, `textGhost`, `textDark`):
//    Provides a 7-step visual hierarchy from primary titles/prices down to muted
//    labels, placeholders, and skeleton blocks.
// 4. Market Direction & Trading (`up`, `down`, `flat`, `trading.buy`, `trading.sell`, `profit`, `loss`):
//    Colors live Bid/Ask price ticks, Buy/Sell order execution buttons, and
//    real-time Profit/Loss readouts (MT5-style blue for up/profit, red for down/loss).
// 5. Chart (`chart`) & Asset Categories (`categories`):
//    Styles candlestick chart canvases, gridlines, volume bars, crosshairs, and
//    instrument category badges (Forex, Crypto, Metal, Index, Commodity).
// 6. Shadows, Font Sizes & Radii (`shadows`, `fontSize`, `radius`):
//    Controls floating menu elevation, numeric pixel text sizes, and corner rounding.
// =============================================================================

// ── Trading sub-tokens ────────────────────────────────────────────────────────
export type TradingTokens = {
  buy: {
    primary: string;   // Main fill color for Buy order buttons
    hover: string;     // Hover/highlighted state color for Buy buttons
    active: string;    // Pressed/active state color for Buy buttons
    dark: string;      // Deep shade for Buy button borders and depth accents
    gradient: string;  // Vertical gradient fill for prominent Buy CTAs
    glow: string;      // Outer glow shadow around active Buy controls
  };
  sell: {
    primary: string;   // Main fill color for Sell order buttons
    hover: string;     // Hover/highlighted state color for Sell buttons
    active: string;    // Pressed/active state color for Sell buttons
    dark: string;      // Deep shade for Sell button borders and depth accents
    gradient: string;  // Vertical gradient fill for prominent Sell CTAs
  };
  profit: string;       // Positive PnL text and badge color in positions/history UI
  loss: string;         // Negative PnL text and badge color in positions/history UI
  bidUp: string;        // Live quote price color when tick moves upward
  bidDown: string;      // Live quote price color when tick moves downward
  priceDefault: string; // Neutral quote price color when unchanged
};

export type ChartTokens = {
  background: string; // Main candlestick/line chart canvas background color
  grid: string;       // Horizontal and vertical chart price/time grid lines
  bullCandle: string; // Bullish (upward) candle body and wick color
  bearCandle: string; // Bearish (downward) candle body and wick color
  volumeUp: string;   // Bullish volume histogram bar fill color
  volumeDown: string; // Bearish volume histogram bar fill color
  crosshair: string;  // Interactive chart inspection crosshair line color
};

export type CategoryTokens = {
  forex: string;     // UI badge/pill color for Forex currency pairs
  crypto: string;    // UI badge/pill color for Cryptocurrency instruments
  metal: string;     // UI badge/pill color for Spot Metals (Gold, Silver, etc.)
  index: string;     // UI badge/pill color for Stock Market Indices
  commodity: string; // UI badge/pill color for Energy and Commodity instruments
};

// ── Full GDark shape (Dark Mode UI Palette) ───────────────────────────────────
export const GDark = {
  // ── Backgrounds (flat + namespaced) ────────────────────────────────────────
  bg: '#121212',                          // Primary screen canvas background across dark-themed views
  bgRoot: '#121212',                      // Root navigation container background behind all screens
  bgSecondary: '#1E1E1E',                 // Secondary surface for grouped panels, headers, and bottom sheets
  glass1: '#1E1E1E',                      // Elevated control surface (buttons, icon boxes, segmented pills on cards)
  glass2: '#1E1E1E',                      // Primary surface for cards, modal dialogs, and floating panels
  glass3: 'rgba(255,255,255,0.08)',       // Translucent white overlay shown when a row, tab, or button is pressed/selected
  inputBg: '#1E1E1E',                     // Fill color inside text inputs, search bars, and lot/price steppers

  // ── Borders ────────────────────────────────────────────────────────────────
  border: 'rgba(255,255,255,0.10)',       // Default 1px structural border around cards, dialogs, and inputs
  borderSubtle: 'rgba(255,255,255,0.08)', // Hairline row separator between watchlist quotes, positions, and settings rows
  borderMedium: 'rgba(255,255,255,0.10)', // Medium-contrast divider line used in metric rows and table sections
  borderHi: 'rgba(255,255,255,0.15)',     // Stronger border highlighting active/focused inputs and selected cards
  borderHover: 'rgba(255,255,255,0.12)',  // Border tint applied when interactive controls are hovered or touched
  borderZinc: 'rgba(255,255,255,0.10)',   // Neutral structural outline alias for standard containers

  // ── Text ───────────────────────────────────────────────────────────────────
  text: '#FFFFFF',                        // Primary high-contrast white text for headings, symbols, and main values
  textSub: 'rgba(235,235,245,0.62)',      // Secondary readable text for subtitles, symbol descriptions, and sub-labels
  textMuted: 'rgba(235,235,245,0.54)',    // Muted text for field labels, timestamps, and unselected tab bar labels
  textDimmed: 'rgba(235,235,245,0.46)',   // Dimmed text for input placeholders, hints, and secondary metadata
  textFaint: 'rgba(235,235,245,0.32)',    // Low-opacity text for disabled controls, inactive icons, and watermarks
  textGhost: '#1E1E1E',                   // Background-blended fill for skeleton placeholders and ghost UI elements
  textDark: '#000000',                    // Pure black text for rendering readable labels on bright/light badges

  // ── Up / Down (legacy alias → trading.bidUp/Down) ──────────────────────────
  up: '#4597FF',                          // Bullish upward movement indicator color (MT5-style electric blue)
  upGlow: 'rgba(69,151,255,0.15)',        // Soft blue background tint/halo behind upward price change badges
  down: '#EF4444',                        // Bearish downward movement indicator color (Red 500)
  downGlow: 'rgba(239,68,68,0.15)',       // Soft red background tint/halo behind downward price change badges
  flat: 'rgba(235,235,245,0.62)',         // Neutral gray-white color when price change is 0.00% / unchanged

  // ── Accent ─────────────────────────────────────────────────────────────────
  accent: '#347DFF',                      // Primary brand blue for active tabs, toggles, checkboxes, and action links
  accentGlow: 'rgba(52,125,255,0.22)',    // Translucent blue highlight ring/fill behind active accent elements
  dotGradient: 'linear-gradient(135deg, rgba(235,235,245,0.62), #1E1E1E)', // Gradient string for decorative UI status dots

  // ── Trading ────────────────────────────────────────────────────────────────
  trading: {
    buy: {
      primary: '#347DFF',                 // Default blue background fill for Buy market/pending buttons
      hover: '#5B95FF',                   // Lighter blue fill when a Buy button is hovered
      active: '#2563EB',                  // Darker blue fill while a Buy button is actively pressed
      dark: '#1D4ED8',                    // Deep blue accent for Buy button borders and bottom depth edges
      gradient: 'linear-gradient(180deg, #5B95FF 0%, #347DFF 50%, #2563EB 100%)', // Vertical gradient for rich Buy buttons
      glow: '0 0 6px rgba(52,125,255,0.6)', // Blue outer glow shadow for emphasized Buy actions
    },
    sell: {
      primary: '#DC2626',                 // Default red background fill for Sell market/pending buttons
      hover: '#EF4444',                   // Lighter red fill when a Sell button is hovered
      active: '#B91C1C',                  // Darker red fill while a Sell button is actively pressed
      dark: '#991B1B',                    // Deep red accent for Sell button borders and bottom depth edges
      gradient: 'linear-gradient(180deg, #EF4444 0%, #DC2626 50%, #B91C1C 100%)', // Vertical gradient for rich Sell buttons
    },
    profit: '#4597FF',                    // Positive profit text color in open positions, account summary, and history
    loss: '#EF4444',                      // Negative loss text color in open positions, account summary, and history
    bidUp: '#4597FF',                     // Quote row Bid/Ask text color when the latest price tick increased
    bidDown: '#EF4444',                   // Quote row Bid/Ask text color when the latest price tick decreased
    priceDefault: '#FFFFFF',              // Default white quote price text when no directional tick is active
  } as TradingTokens,

  // ── Chart ──────────────────────────────────────────────────────────────────
  chart: {
    background: '#121212',                // Dark background fill of the interactive price chart canvas
    grid: 'rgba(255,255,255,0.08)',       // Subtle translucent grid lines across the dark chart background
    bullCandle: '#4597FF',                // Blue fill and wick color for bullish (up) candlesticks
    bearCandle: '#EF4444',                // Red fill and wick color for bearish (down) candlesticks
    volumeUp: 'rgba(69,151,255,0.25)',    // Translucent blue bars for bullish candle volume at the chart bottom
    volumeDown: 'rgba(239,68,68,0.25)',   // Translucent red bars for bearish candle volume at the chart bottom
    crosshair: 'rgba(235,235,245,0.62)',  // Guide line color for the touch crosshair overlay on the chart
  } as ChartTokens,

  // ── Category colors ────────────────────────────────────────────────────────
  categories: {
    forex: '#818CF8',                     // Indigo-400 badge color identifying Forex pairs in symbol lists
    crypto: '#F59E0B',                    // Amber-500 badge color identifying Crypto symbols in symbol lists
    metal: '#EAB308',                     // Yellow-500 badge color identifying Precious Metal symbols
    index: '#94A3B8',                     // Slate-400 badge color identifying Equity Index symbols
    commodity: '#34D399',                 // Emerald-400 badge color identifying Commodity symbols
  } as CategoryTokens,

  // ── Shadows ────────────────────────────────────────────────────────────────
  shadows: {
    dropdown: '0 8px 32px rgba(0,0,0,0.6)', // Deep drop shadow under floating dropdown menus and popovers
    panel: '0 8px 32px rgba(0,0,0,0.6), 0 0 0 1px rgba(52,125,255,0.08)', // Elevated panel shadow with a faint blue rim
    selectedRow: 'inset 2px 0 0 rgba(255,255,255,0.5)', // Left-edge inset bar highlighting an active/selected table row
  },

  // ── Font sizes (numeric px values for React Native) ────────────────────────
  fontSize: {
    xs: 9,                                // 9px micro text for compact badges, spread tags, and dense headers
    sm: 10,                               // 10px small text for timestamps, sub-captions, and minor metadata
    base: 11,                             // 11px dense terminal text for order details and compact rows
    md: 12,                               // 12px standard UI body text for buttons, inputs, and list items
    lg: 13,                               // 13px slightly larger text for symbol names and section titles
    priceBig: 28,                         // 28px hero font size for large pip digits on trade execution tiles
    priceMid: 14,                         // 14px medium font size for primary watchlist and position prices
    priceSmall: 12,                       // 12px small font size for fractional pip superscripts and secondary prices
  },

  // ── Border radius ──────────────────────────────────────────────────────────
  radius: {
    none: 0,                              // 0px sharp corners for edge-to-edge panels and full-width tables
    small: 3,                             // 3px tight rounding for compact tags, checkboxes, and mini buttons
    medium: 6,                            // 6px standard rounding for cards, input fields, and trade buttons
    large: 7,                             // 7px softer rounding for modal dialogs and floating action sheets
    pill: 10,                             // 10px rounded pill corners for filter chips and segmented controls
  },
};

// ── Elite Enterprise Light Theme (Light Mode UI Palette) ──────────────────────
export const GLight = {
  // ── Backgrounds ────────────────────────────────────────────────────────────
  bg: '#F2F4F8',                          // Soft cool-gray canvas background for light-mode screens
  bgRoot: '#F2F4F8',                      // Root navigation container background in light mode
  bgSecondary: '#FFFFFF',                 // Pure white surface for elevated panels, headers, and sheets
  glass1: '#F2F6FC',                      // Ultra-soft recessed blue-gray surface for pills, icon boxes, and controls
  glass2: '#FFFFFF',                      // Pure white surface for cards, modal dialogs, and floating panels
  glass3: 'rgba(59, 130, 246, 0.06)',     // Subtle translucent blue tint shown when rows or buttons are pressed
  inputBg: '#F2F6FC',                     // Recessed light fill inside text inputs and search bars

  // ── Borders ────────────────────────────────────────────────────────────────
  border: '#E3E8F0',                      // Clean light-slate structural 1px border for cards, modals, and inputs
  borderSubtle: '#F3F4F6',                // Very soft hairline divider between list rows and settings items
  borderMedium: '#D1D5DB',                // Mid-tone gray divider for metric rows and section boundaries
  borderHi: '#9CA3AF',                    // Higher-contrast gray border for focused inputs and active elements
  borderHover: '#6B7280',                 // Darker gray border when interactive controls are hovered or active
  borderZinc: '#E3E8F0',                  // Neutral structural border alias matching card outlines in light mode

  // ── Text ───────────────────────────────────────────────────────────────────
  text: '#111827',                        // Deep rich charcoal-black for primary titles, symbols, and values
  textSub: '#4B5563',                     // High-legibility dark gray for subtitles and secondary descriptions
  textMuted: '#6B7280',                   // Medium semantic gray for field labels, timestamps, and inactive tabs
  textDimmed: '#9CA3AF',                  // Lighter gray for input placeholders and low-priority metadata
  textFaint: '#D1D5DB',                   // Pale gray for disabled controls, inactive icons, and subtle watermarks
  textGhost: '#E5E7EB',                   // Near-background light gray for skeleton loading blocks
  textDark: '#030712',                    // Deepest slate-black for maximum contrast text on light surfaces

  // ── Up / Down ──────────────────────────────────────────────────────────────
  up: '#1D4ED8',                          // Deep royal blue (Blue 700) for upward price movement in light mode
  upGlow: 'rgba(29,78,216,0.1)',          // Soft 10% blue background tint behind upward price badges
  down: '#EF4444',                        // Crisp red for downward price movement in light mode
  downGlow: 'rgba(239, 68, 68, 0.1)',     // Soft 10% red background tint behind downward price badges
  flat: '#64748B',                        // Neutral slate gray when price change is 0.00% / unchanged

  // ── Accent ─────────────────────────────────────────────────────────────────
  accent: '#4338CA',                      // Deep Indigo 700 accent for strong contrast on light backgrounds
  accentGlow: 'rgba(67, 56, 202, 0.15)',  // Translucent indigo halo/fill behind active controls and switches
  dotGradient: 'linear-gradient(135deg, #94A3B8, #CBD5E1)', // Light-mode gradient for decorative status dots

  // ── Trading ────────────────────────────────────────────────────────────────
  trading: {
    buy: {
      primary: '#2563EB',                 // Professional Blue 600 fill for primary Buy buttons in light mode
      hover: '#1D4ED8',                   // Slightly deeper blue when a Buy button is hovered
      active: '#1E40AF',                  // Dark blue fill while a Buy button is actively pressed
      dark: '#1E3A8A',                    // Deep navy accent for Buy button borders and depth edges
      gradient: 'linear-gradient(180deg, #3B82F6 0%, #2563EB 50%, #1D4ED8 100%)', // Vertical gradient for Buy buttons
      glow: '0 4px 14px rgba(37, 99, 235, 0.3)', // Soft blue drop-glow under prominent Buy buttons
    },
    sell: {
      primary: '#DC2626',                 // Vibrant Red 600 fill for primary Sell buttons in light mode
      hover: '#B91C1C',                   // Deeper red when a Sell button is hovered
      active: '#991B1B',                  // Dark crimson fill while a Sell button is actively pressed
      dark: '#7F1D1D',                    // Deepest red accent for Sell button borders and depth edges
      gradient: 'linear-gradient(180deg, #EF4444 0%, #DC2626 50%, #B91C1C 100%)', // Vertical gradient for Sell buttons
    },
    profit: '#1D4ED8',                    // High-contrast blue text for positive PnL on white/light rows
    loss: '#DC2626',                      // High-contrast red text for negative PnL on white/light rows
    bidUp: '#1D4ED8',                     // Live quote Bid/Ask color on upward ticks in light mode
    bidDown: '#DC2626',                   // Live quote Bid/Ask color on downward ticks in light mode
    priceDefault: '#0F172A',              // Dark slate default quote price text when static
  } as TradingTokens,

  // ── Chart ──────────────────────────────────────────────────────────────────
  chart: {
    background: '#FFFFFF',                // Clean pure white background for the light-mode chart canvas
    grid: '#F1F5F9',                      // Very soft Slate-100 grid lines on the white chart canvas
    bullCandle: '#1D4ED8',                // Deep blue body and wick color for bullish candlesticks
    bearCandle: '#DC2626',                // Crisp red body and wick color for bearish candlesticks
    volumeUp: 'rgba(29,78,216,0.1)',      // Subtle 10% blue bars for bullish volume histogram
    volumeDown: 'rgba(220, 38, 38, 0.1)', // Subtle 10% red bars for bearish volume histogram
    crosshair: '#94A3B8',                 // Medium slate crosshair guide lines on the white chart canvas
  } as ChartTokens,

  // ── Category colors ────────────────────────────────────────────────────────
  categories: {
    forex: '#4F46E5',                     // Indigo-600 badge color for Forex pairs on light backgrounds
    crypto: '#F59E0B',                    // Amber-500 badge color for Cryptocurrency instruments
    metal: '#EAB308',                     // Yellow-500 badge color for Spot Metal instruments
    index: '#64748B',                     // Slate-500 badge color for Equity Index instruments
    commodity: '#059669',                 // Emerald-600 badge color for Commodity instruments
  } as CategoryTokens,

  // ── Shadows ────────────────────────────────────────────────────────────────
  shadows: {
    dropdown: '0 10px 40px -10px rgba(15, 23, 42, 0.12)', // Soft ambient shadow for light-mode dropdown menus
    panel: '0 4px 12px rgba(15, 23, 42, 0.05), 0 0 0 1px rgba(15, 23, 42, 0.03)', // Subtle card elevation shadow
    selectedRow: 'inset 2px 0 0 rgba(37, 99, 235, 1)', // Solid blue left-edge bar marking a selected row
  },

  // ── Font sizes (numeric px values for React Native) ────────────────────────
  fontSize: {
    xs: 9,                                // 9px micro text for compact badges, spread tags, and dense headers
    sm: 10,                               // 10px small text for timestamps, sub-captions, and minor metadata
    base: 11,                             // 11px dense terminal text for order details and compact rows
    md: 12,                               // 12px standard UI body text for buttons, inputs, and list items
    lg: 13,                               // 13px slightly larger text for symbol names and section titles
    priceBig: 28,                         // 28px hero font size for large pip digits on trade execution tiles
    priceMid: 14,                         // 14px medium font size for primary watchlist and position prices
    priceSmall: 12,                       // 12px small font size for fractional pip superscripts and secondary prices
  },

  // ── Border radius ──────────────────────────────────────────────────────────
  radius: {
    none: 0,                              // 0px sharp corners for edge-to-edge panels and full-width tables
    small: 3,                             // 3px tight rounding for compact tags, checkboxes, and mini buttons
    medium: 6,                            // 6px standard rounding for cards, input fields, and trade buttons
    large: 7,                             // 7px softer rounding for modal dialogs and floating action sheets
    pill: 10,                             // 10px rounded pill corners for filter chips and segmented controls
  },
};

export type ThemeColors = typeof GDark;

// Static dark theme fallback for style modules evaluated outside React components
export const G = GDark;
