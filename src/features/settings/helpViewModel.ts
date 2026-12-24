// =============================================================================
// FILE: src/features/settings/helpViewModel.ts
//
// WHAT THIS FILE DOES (in simple words):
// Holds the Help & FAQ content and pure filtering/search helpers used by the
// Help screen: the list of FAQ items across Account, Trading, Charts, and
// Safety categories, category counters, keyword search (`selectHelpFaqItems`),
// summary counts, and a pre-filled support `mailto:` link builder.
// =============================================================================

import type Ionicons from '@expo/vector-icons/Ionicons';
import { DEFAULT_APP_LEGAL_LINKS } from '../../config/legalLinks';

// Shared data shapes for FAQ categories, entries, counts, and email links.
export type HelpFaqCategory = 'All' | 'Account' | 'Trading' | 'Charts' | 'Safety';

export type HelpFaqItem = {
  id: string;
  category: Exclude<HelpFaqCategory, 'All'>;
  question: string;
  answer: string;
  icon: keyof typeof Ionicons.glyphMap;
};

export type HelpSummary = {
  faqCount: number;
  categoryCount: number;
};

export type HelpCategoryCounts = Record<HelpFaqCategory, number>;

export type SelectHelpFaqItemsOptions = {
  items?: HelpFaqItem[];
  category?: HelpFaqCategory;
  query?: string;
};

export type HelpMailtoOptions = {
  appName: string;
  appVersion: string;
  appBuildVersion?: string | null;
  platform: string;
  supportEmail?: string;
};

// Default support email address pulled from the central legal configuration.
export const HELP_SUPPORT_EMAIL = DEFAULT_APP_LEGAL_LINKS.supportEmail;

// Static copy displayed in the top hero card of the Help screen.
export const HELP_HEADER = {
  title: 'FAQ',
  label: 'Help Center',
  body: 'Fast answers for the most common account, trading, chart, and safety questions inside RTX5.',
} as const;

// Ordered list of filter chips shown across the top of the FAQ list.
export const HELP_CATEGORY_FILTERS: HelpFaqCategory[] = ['All', 'Account', 'Trading', 'Charts', 'Safety'];

// Built-in FAQ entries grouped across Account, Trading, Charts, and Safety topics.
export const HELP_FAQ_ITEMS: HelpFaqItem[] = [
  // --- Account (10) ---
  {
    id: 'connect-account',
    category: 'Account',
    question: 'How do I connect a trading account?',
    answer:
      'Open Settings, tap Accounts (or tap Get started in the left menu), choose your broker, and enter your Login ID and Master Password. RTX5 automatically shows if your account is Demo, Real, or Contest.',
    icon: 'person-circle-outline',
  },
  {
    id: 'guest-browsing',
    category: 'Account',
    question: 'Can I view live prices and charts without logging in?',
    answer:
      'Yes. When you are signed out, RTX5 connects to a free live price feed so you can check Quotes and Charts right away. If you tap Buy or Sell, the app asks you to log in or open a demo account, and it lets you review the order first instead of sending it automatically.',
    icon: 'eye-outline',
  },
  {
    id: 'open-demo-account',
    category: 'Account',
    question: 'How do I open a demo account, and why is it hidden for some brokers?',
    answer:
      'Tap New Account in Settings—or tap + in Accounts, pick a broker, and tap Open a demo account. Fill in your details and set a password (at least 8 characters with a letter and a number). Some brokers turn off demo signup, so only Login is shown for those brokers.',
    icon: 'person-add-outline',
  },
  {
    id: 'contest-accounts',
    category: 'Account',
    question: 'How do I log in to a contest account?',
    answer:
      'Sign in on the normal Login Account screen using your broker, contest Login ID, and password. RTX5 automatically detects it and shows a Contest tag on your account card.',
    icon: 'trophy-outline',
  },
  {
    id: 'switch-account',
    category: 'Account',
    question: 'Can I switch between saved accounts without losing my settings?',
    answer:
      'Yes. RTX5 saves up to 50 accounts under Accounts → Other Accounts. Tap a saved account and press Switch to connect in one tap (if Save password was on), while your theme, language, watchlists, and chart drawings stay saved on your phone.',
    icon: 'swap-horizontal-outline',
  },
  {
    id: 'account-metrics',
    category: 'Account',
    question: 'What do Balance, Equity, Margin, Free Margin, and Margin Level mean?',
    answer:
      'Balance is your account money without open trades. Equity is your Balance plus your live open profit or loss. Margin is the amount held for open trades, Free Margin is what you have left for new trades, and Margin Level (%) shows your account health while trades are open.',
    icon: 'wallet-outline',
  },
  {
    id: 'change-passwords',
    category: 'Account',
    question: 'How do I change my password or clear a saved password?',
    answer:
      'Open Accounts, tap the top-right menu (⋮), and choose Change master password, Change investor password, or Clear saved password. Your new password needs at least 8 characters with one letter and one number, and your old master password stops working right away.',
    icon: 'key-outline',
  },
  {
    id: 'investor-readonly',
    category: 'Account',
    question: 'What is an investor login and why does trading ask for my master password?',
    answer:
      'An investor password gives view-only access so you can watch prices, charts, and balances without placing trades. If you tap Buy, Sell, Close, or Modify, RTX5 asks you to sign in with your master password first.',
    icon: 'reader-outline',
  },
  {
    id: 'broker-health-status',
    category: 'Account',
    question: 'What do the status labels in the Brokers list mean?',
    answer:
      'Green (Market data available) means live prices are working normally. Yellow (Prices delayed) means prices are slow, Red (Provider unavailable) means the price feed is down, and a lock icon means that broker is not ready to connect yet.',
    icon: 'server-outline',
  },
  {
    id: 'logout-vs-delete',
    category: 'Account',
    question: 'What is the difference between Logout, Delete account, and Request Account Deletion?',
    answer:
      'Logout in Settings signs you out but keeps your saved accounts list on your phone. Delete account in Accounts removes that saved login from your phone only. To permanently delete your account and personal data, go to Settings → About → Request Account Deletion.',
    icon: 'log-out-outline',
  },

  // --- Trading (10) ---
  {
    id: 'one-click',
    category: 'Trading',
    question: 'Why is one-click trading turned off?',
    answer:
      'One-click trading stays off until you accept its terms in Settings → One Click Trading (or from the Chart quick-trade popup). You can turn it off anytime in Settings so the app asks you to confirm before placing orders.',
    icon: 'flash-outline',
  },
  {
    id: 'order-types',
    category: 'Trading',
    question: 'Which order types can I place?',
    answer:
      'On the Order screen, you can place Market Execution orders plus 6 pending orders: Buy Limit, Sell Limit, Buy Stop, Sell Stop, Buy Stop Limit, and Sell Stop Limit.',
    icon: 'swap-vertical-outline',
  },
  {
    id: 'execution-modes-requote',
    category: 'Trading',
    question: 'What are Market, Instant, Request, and Exchange execution, and what is a Requote?',
    answer:
      'Your broker sets how each symbol fills. Market fills at the live price; Instant lets you set max price slip (Deviation) and shows a Requote popup if the price moves so you can Accept or Decline; Request shows a live quote with a countdown before you confirm; Exchange sends the order directly to the exchange.',
    icon: 'pulse-outline',
  },
  {
    id: 'fill-and-expiration',
    category: 'Trading',
    question: 'What do Fill Policy (FOK, IOC, Return, BOC) and Expiration mean?',
    answer:
      'Fill Policy decides what happens if only part of your order can fill: FOK fills all or cancels, IOC fills what is ready and cancels the rest, Return keeps the rest open, and BOC (limit orders only) cancels if it would fill right away. Expiration sets how long a pending order stays active: GTC (until you cancel it), Today, or a chosen date and time.',
    icon: 'hourglass-outline',
  },
  {
    id: 'position-actions',
    category: 'Trading',
    question: 'How do I open trade actions on the Trade screen?',
    answer:
      'Tap a trade once to see its Ticket, Open time, Swap, and Commission. Double-tap to edit SL/TP, swipe left for quick buttons (Close, Modify, New Order, Chart, Bulk, and Close Sell), or press and hold for the full menu including Partial close and Close By.',
    icon: 'briefcase-outline',
  },
  {
    id: 'modify-sl-tp',
    category: 'Trading',
    question: 'How do I set or change Stop Loss and Take Profit, and why might an edit fail?',
    answer:
      'Tap the SL/TP label, double-tap a trade, or pick Modify position to adjust Stop Loss and Take Profit with live profit and loss estimates. Prices must be on the right side of the current price and outside your broker minimum distance—if price is too close, the broker blocks changes.',
    icon: 'trending-up-outline',
  },
  {
    id: 'partial-close-scale',
    category: 'Trading',
    question: 'How do I close part of a trade or add more volume?',
    answer:
      'Press and hold a trade and tap Partial close (or switch to the Close Position tab in Modify Position) to enter a smaller lot size and close only part of it. In Modify Position, lowering the lot size partially closes the difference, while raising the lot size opens an extra trade in the same direction.',
    icon: 'pie-chart-outline',
  },
  {
    id: 'close-by',
    category: 'Trading',
    question: 'How do Close By and Multiple Close By work?',
    answer:
      'If you have both a Buy and a Sell open on the same symbol, press and hold one of them and tap Close By. You can close it against one opposite trade (Close By) or close all opposite pairs on that symbol together (Multiple Close By).',
    icon: 'git-compare-outline',
  },
  {
    id: 'bulk-operations',
    category: 'Trading',
    question: 'How do I close multiple trades or cancel multiple pending orders at once?',
    answer:
      'On the Trade screen, tap the "..." button in the Positions or Orders bar (or swipe left on a trade and tap the Layers icon). You can close All, Profitable, Losing, Buy, or Sell positions, or delete All, Buy, or Sell pending orders in one tap.',
    icon: 'checkmark-done-outline',
  },
  {
    id: 'trade-history-filters',
    category: 'Trading',
    question: 'How do I sort and filter my trade history?',
    answer:
      'Open History and tap "..." to switch between Positions, Orders, and Deals, or sort by Ticket, Volume, Open Time, Close Time, or Profit. Tap the clock icon at the top right to pick Today, Last week, Last month, Last 3 months, Last 6 months, Last year, All time, or Custom dates. Deposits and withdrawals appear under Deals and do not change your trade profit total.',
    icon: 'time-outline',
  },

  // --- Charts (10) ---
  {
    id: 'quote-watchlist',
    category: 'Charts',
    question: 'How do I add, search, hide, or change the view of symbols in Quotes?',
    answer:
      'Tap + in Quotes to browse folders or search for new symbols, and tap the search icon to filter your list. Tap any symbol to open Order, Chart, Market Statistics, Properties, or switch between Advanced view (full details) and Simple view (Bid and Ask only). Press and hold a symbol and tap Hide to remove it.',
    icon: 'list-outline',
  },
  {
    id: 'symbol-specs-stats',
    category: 'Charts',
    question: 'Where can I see contract size, swaps, margin, trading hours, and daily range?',
    answer:
      'Tap any symbol in Quotes and choose Properties to view contract size, min/max lot size, swap rates, commissions, margin per lot, and trading hours. Choose Market Statistics to see today High, Low, Open, Previous Close, Spread, and daily price range.',
    icon: 'information-circle-outline',
  },
  {
    id: 'chart-state',
    category: 'Charts',
    question: 'Are my chart drawings, timeframe, and style saved automatically?',
    answer:
      'Yes. Your chosen symbol, timeframe, chart style (Candlestick, Hollow Candles, Renko, Line, or Area), drawings, colors, and display settings stay saved on your phone even when you reopen the app or switch accounts.',
    icon: 'stats-chart-outline',
  },
  {
    id: 'chart-radial-and-split',
    category: 'Charts',
    question: 'How do I switch timeframes, use the tap wheel, or view two charts at once?',
    answer:
      'Tap anywhere on the chart to open the round menu with all 9 timeframes (M1 to MN) and shortcuts for Tile windows, Drawing Tools, Chart Options, Symbols, and Indicators. In Tile windows, tap New Window to open up to 2 charts side by side or stacked top and bottom.',
    icon: 'grid-outline',
  },
  {
    id: 'drawing-tools',
    category: 'Charts',
    question: 'Which drawing tools can I use on the Chart?',
    answer:
      'Tap the pencil icon on the Chart toolbar to choose from 26 tools, including Trend lines, Horizontal/Vertical lines, Channels, Fibonacci, Elliott Wave, Long/Short risk tools, Shapes, Brush, Text, and Price Measure. You can also turn on Magnet Mode, Undo/Redo, Lock or Hide drawings, and tap any drawing to edit its color, line style, or text.',
    icon: 'brush-outline',
  },
  {
    id: 'chart-colors-and-prefs',
    category: 'Charts',
    question: 'How do I change chart colors, Ask line, volumes, or trade arrows?',
    answer:
      'Tap the sliders icon on the Chart toolbar to open Chart Preferences and turn on or off the Ask line, Grid, Period separators, Volume bars, Trade levels, Buy/Sell lines, Trade history arrows, and Auto-scale. Open Chart Schema & Colors to choose a preset theme or pick custom canvas and candle colors with a live preview.',
    icon: 'color-palette-outline',
  },
  {
    id: 'bar-replay',
    category: 'Charts',
    question: 'How do Bar Replay and practice paper trading work?',
    answer:
      'When signed in, tap the rewind icon on the Chart toolbar (or tap the chart → Chart Options → Replay from here) to jump back to an earlier candle or date and replay past price movement at 0.1x to 30x speed. You can practice Buy, Sell, and pending orders with virtual money and see a full result summary when you exit—real trading is paused until you leave Bar Replay.',
    icon: 'play-back-outline',
  },
  {
    id: 'indicators-status',
    category: 'Charts',
    question: 'Why do Technical Indicators say "Indicators Coming Soon"?',
    answer:
      'The 32 indicators in the Indicators menu are temporarily locked while server support is being finished. Volume bars, all 26 drawing tools, and Bar Replay are already ready to use on Chart.',
    icon: 'layers-outline',
  },
  {
    id: 'analytics-and-dom',
    category: 'Charts',
    question: 'Where can I check Depth of Market (order book) and symbol Analytics?',
    answer:
      'Tap the ⋮ menu on Chart and choose Analytics. You can check price performance (Hour, Today, Week, Month, Year), daily range, the live Depth of Market order book (when your broker provides it), and related market news.',
    icon: 'analytics-outline',
  },
  {
    id: 'economic-calendar-news-journal',
    category: 'Charts',
    question: 'How do Economic Calendar, Market News, and Journal work?',
    answer:
      'Open them from Settings or the left menu. Economic Calendar lists upcoming market events with currency and High/Medium/Low impact filters. Market News shows clean, easy-to-read updates (you can filter by your chart symbol or pause it in Settings → Enable News). Journal shows your live account activity, order speed, and connection logs when signed in.',
    icon: 'calendar-outline',
  },

  // --- Safety (10) ---
  {
    id: 'market-content',
    category: 'Safety',
    question: 'Is anything in the app financial advice?',
    answer:
      'No. Market News, Economic Calendar, Analytics, Help, and the User Guide are for information only. They are not financial or investment advice.',
    icon: 'shield-checkmark-outline',
  },
  {
    id: 'private-details',
    category: 'Safety',
    question: 'What personal details should I never share?',
    answer:
      'Never share your passwords, 2FA or recovery codes, bank card numbers, or remote access to your phone. Only contact support through Settings → Support or Settings → Report a Bug.',
    icon: 'lock-closed-outline',
  },
  {
    id: 'two-factor-auth',
    category: 'Safety',
    question: 'How do I sign in if Two-Factor Authentication (2FA) is turned on?',
    answer:
      'On the Login screen, tap "Have a 2FA code?"—or wait for the Authenticator Code box to pop up automatically—and enter the 6 to 8 digit code from your authenticator app or a 12-character backup recovery code.',
    icon: 'keypad-outline',
  },
  {
    id: 'balance-privacy',
    category: 'Safety',
    question: 'How do I hide my balance on the Settings screen?',
    answer:
      'Tap the eye icon next to Balance on the top card in Settings to hide your amount as ••••••. Tap the eye icon again whenever you want to show it.',
    icon: 'eye-off-outline',
  },
  {
    id: 'language-and-theme',
    category: 'Safety',
    question: 'How do I change the language or switch between Light and Dark mode?',
    answer:
      'Open Settings → Language to pick from 15 languages (including English, Spanish, Hindi, Bengali, Arabic, French, German, Chinese, Japanese, and more). To switch between Light and Dark mode, use Settings → Theme or the Theme toggle in the left menu.',
    icon: 'globe-outline',
  },
  {
    id: 'ping-and-offline',
    category: 'Safety',
    question: 'What do Ping, Trade Time, and Offline mean?',
    answer:
      'Ping shows your connection speed to the broker server (green under 200 ms is fast; yellow at 200 ms or more is slower). On Quotes, tap Ping at the top right to switch between Ping and Trade Time (how fast your last trade ran). If your internet drops, an Offline label appears until you reconnect.',
    icon: 'wifi-outline',
  },
  {
    id: 'report-bug-shake',
    category: 'Safety',
    question: 'How do I report a problem or turn off Shake-to-Report?',
    answer:
      'Open Settings → Report a Bug (or About → Report a Bug) to explain the issue and attach up to 5 PNG, JPG, MP4, or PDF files (up to 10 MB each; you preview every file first so you do not share private info). You can also shake your phone 3 times to report a bug (it pauses while placing or editing trades), or tap Disable Shake-to-Report on the popup to turn it off.',
    icon: 'bug-outline',
  },
  {
    id: 'memory-performance',
    category: 'Safety',
    question: 'How do I check app memory, clear cache, or show the floating RAM monitor?',
    answer:
      'Open Settings → Memory & Performance to see how much memory and storage the app is using. Tap Optimize & Free Memory to clean up unused cache, tap Copy Report to copy a safe summary without private data, or turn on Live Floating RAM Monitor to see a small movable memory bar over your screens.',
    icon: 'hardware-chip-outline',
  },
  {
    id: 'ota-updates-recovery',
    category: 'Safety',
    question: 'How do automatic app updates and Safe Recovery work?',
    answer:
      'RTX5 downloads new updates quietly in the background without interrupting your trading and applies them automatically the next time you close and reopen the app. If the app ever fails to start after an update, RTX5 Safe Recovery opens automatically to download a fix—your open trades and money always stay completely safe on your broker server.',
    icon: 'cloud-download-outline',
  },
  {
    id: 'local-data-privacy',
    category: 'Safety',
    question: 'What stays on my phone, and where are the Privacy Policy and User Guide?',
    answer:
      'Your watchlists, chart drawings, colors, language, theme, and saved account shortcuts stay on your phone, while your balance, orders, and trades stay on your broker server. RTX5 does not use ad trackers; open Settings → About anytime to read the Privacy Policy, full User Guide, or request account deletion.',
    icon: 'document-text-outline',
  },
];

// Returns only FAQ items matching the chosen topic, or the full list when "All" is chosen.
export function filterHelpFaqItems(
  items: HelpFaqItem[] = HELP_FAQ_ITEMS,
  category: HelpFaqCategory = 'All',
): HelpFaqItem[] {
  return category === 'All' ? items : items.filter((item) => item.category === category);
}

// Counts how many FAQ entries exist in each filter chip category so badges stay accurate.
export function getHelpCategoryCounts(items: HelpFaqItem[] = HELP_FAQ_ITEMS): HelpCategoryCounts {
  return HELP_CATEGORY_FILTERS.reduce((counts, category) => {
    counts[category] = filterHelpFaqItems(items, category).length;
    return counts;
  }, {} as HelpCategoryCounts);
}

// Filters FAQ items by category first, then performs case-insensitive keyword matching across category, question, and answer.
export function selectHelpFaqItems({
  items = HELP_FAQ_ITEMS,
  category = 'All',
  query = '',
}: SelectHelpFaqItemsOptions = {}): HelpFaqItem[] {
  const filteredByCategory = filterHelpFaqItems(items, category);
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return filteredByCategory;
  }

  return filteredByCategory.filter((item) => {
    const searchable = `${item.category} ${item.question} ${item.answer}`.toLowerCase();
    return searchable.includes(normalizedQuery);
  });
}

// Computes high-level totals (total questions and unique topic categories) for summary badges.
export function buildHelpSummary(items: HelpFaqItem[] = HELP_FAQ_ITEMS): HelpSummary {
  return {
    faqCount: items.length,
    categoryCount: new Set(items.map((item) => item.category)).size,
  };
}

// Builds a pre-filled support email URI with app version, build number, and platform metadata.
export function buildHelpMailto({
  appName,
  appVersion,
  appBuildVersion,
  platform,
  supportEmail = HELP_SUPPORT_EMAIL,
}: HelpMailtoOptions): string {
  const subject = `${appName} help request`;
  const bodyLines = [
    `App: ${appName}`,
    `Version: ${appVersion}`,
    ...(appBuildVersion?.trim() ? [`Build: ${appBuildVersion.trim()}`] : []),
    `Platform: ${platform}`,
    '',
    'Describe your question or issue here.',
    '',
    'Account login:',
    'Broker server:',
  ];

  return `mailto:${supportEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyLines.join('\n'))}`;
}
