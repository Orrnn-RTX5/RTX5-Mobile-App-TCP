// =============================================================================
// FILE: src/features/settings/JournalScreen/types.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines all TypeScript types for the personal trade-reflection journal —
// especially `TradeJournalEntry`, which models everything a trader might record
// about a trade: basic execution numbers, chart setup, trade management,
// emotions/discipline, and post-trade lessons.
//
// WORDS USED:
// - TradingSession: global market window (`Asian`, `London`, `New York`,
//   `Overlap` when London and NY are both open, or `Out of Session`).
// - Timeframe: chart candle size (`M1` = 1 minute, `H1` = 1 hour, `D1` = 1 day,
//   `W1` = 1 week).
// - Lot size: trade volume unit; Pips: small unit of currency price change.
// - Final R-multiple (`finalRMultiple`): trade profit or loss expressed as a
//   multiple of the initial risk (e.g. `+2.5` means +2.5R win, `-1.0` means
//   full stop-loss hit).
// - Max drawdown during trade: the deepest unrealized loss the trade dipped to
//   before closing.
// =============================================================================

// Allowed market window, asset class, direction, strategy, chart timeframe, and outcome union types.
export type TradingSession = 'Asian' | 'London' | 'New York' | 'Overlap' | 'Out of Session';

export type MarketType = 'Forex' | 'Gold/Metals' | 'Crypto' | 'Indices' | 'Stocks';

export type TradeDirection = 'Buy' | 'Sell';

export type StrategyType = 'Breakout' | 'Retest' | 'Reversal' | 'Continuation' | 'Support/Resistance' | 'Supply/Demand' | 'News' | 'Scalping' | 'Custom';

export type Timeframe = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1' | 'W1';

export type TrendDirection = 'Bullish' | 'Bearish' | 'Ranging';

export type SetupType = 'Breakout' | 'Retest' | 'Reversal' | 'Continuation';

export type TradeCloseType = 'TP Hit' | 'SL Hit' | 'Manual Close' | 'Partial Close' | 'Breakeven';

export type RuleFollowing = 'Yes' | 'No' | 'Partial';

export type Emotion = 'Calm' | 'Fear' | 'Greed' | 'FOMO' | 'Revenge' | 'Overconfident' | 'Hesitation' | 'Neutral';

export type TradeResult = 'Win' | 'Loss' | 'Breakeven' | 'Open';

// Full journal record combining broker execution prices, chart setup, trade management, psychology, and lessons.
export interface TradeJournalEntry {
  id: string;
  createdAt: string; 
  
  // 1. Basic Details
  date: string; 
  session: TradingSession;
  market: MarketType;
  symbol: string;
  tradeType: TradeDirection;
  strategy: StrategyType;
  timeframe?: Timeframe;
  
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  exitPrice?: number;
  lotSize?: number;
  riskAmount?: number;
  
  riskPercentage?: number;
  rewardToRiskRatio?: number;
  pnlMoney?: number;
  pnlPips?: number;
  finalRMultiple?: number;
  result?: TradeResult;
  accountBalanceBefore?: number;
  accountBalanceAfter?: number;

  // 2. Setup
  entryReason?: string;
  marketStructure?: string;
  trendDirection?: TrendDirection;
  supportResistanceLevel?: string;
  setupType?: SetupType;
  confirmationUsed?: string;
  newsImpact?: string;

  // 3. Management
  slMoved?: boolean;
  partialProfitTaken?: boolean;
  closeType?: TradeCloseType;
  followedPlan?: RuleFollowing;
  maxDrawdownDuringTrade?: number;
  maxProfitDuringTrade?: number;

  // 4. Psychology & Discipline
  emotionBefore?: Emotion;
  emotionDuring?: Emotion;
  emotionAfter?: Emotion;
  brokeRule?: boolean;
  disciplineScore?: number; 

  // 5. Media & Reflection
  screenshotBefore?: string;
  screenshotDuring?: string;
  screenshotAfter?: string;
  screenshotNotes?: string;
  didRight?: string;
  didWrong?: string;
  improveNextTime?: string;
  mainLesson?: string;
}
