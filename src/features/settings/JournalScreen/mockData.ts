// =============================================================================
// FILE: src/features/settings/JournalScreen/mockData.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides two realistic sample `TradeJournalEntry` records (`MOCK_TRADES`) —
// one disciplined winning XAUUSD (Gold) trade and one impulsive losing EURUSD
// trade — used for previews, tests, or UI development of the personal trade
// journal components (`AnalyticsTab`, `ReviewTab`, `TradeDetailDrawer`).
// =============================================================================

import { TradeJournalEntry } from './types';

// Static sample trade records used in previews and tests to exercise winning and losing journal layouts.
export const MOCK_TRADES: TradeJournalEntry[] = [
  // Sample 1: Disciplined winning Gold (XAUUSD) short trade that hit Take Profit for +3.1R.
  {
    id: "trd_1",
    createdAt: "2026-05-12T08:30:00Z",
    date: "2026-05-12T08:15:00Z",
    session: "London",
    market: "Gold/Metals",
    symbol: "XAUUSD",
    tradeType: "Sell",
    strategy: "Supply/Demand",
    timeframe: "M15",
    entryPrice: 2345.50,
    stopLoss: 2350.50,
    takeProfit: 2330.00,
    exitPrice: 2330.00,
    lotSize: 1.0,
    riskAmount: 500.00,
    rewardToRiskRatio: 3.1,
    pnlMoney: 1550.00,
    pnlPips: 155.0,
    finalRMultiple: 3.1,
    result: "Win",
    accountBalanceBefore: 100000.00,
    accountBalanceAfter: 101550.00,
    entryReason: "Price swept liquidity above previous daily high and rejected strongly forming a bearish engulfing on M15.",
    marketStructure: "Bearish lower timeframe shift inside HTF supply.",
    trendDirection: "Bearish",
    supportResistanceLevel: "Supply zone at 2345-2350",
    setupType: "Reversal",
    confirmationUsed: "Bearish engulfing M15, RSI divergence",
    newsImpact: "No major news. Traded purely technical.",
    slMoved: true,
    partialProfitTaken: true,
    closeType: "TP Hit",
    followedPlan: "Yes",
    maxDrawdownDuringTrade: -120.00,
    maxProfitDuringTrade: 1550.00,
    emotionBefore: "Calm",
    emotionDuring: "Neutral",
    emotionAfter: "Calm",
    brokeRule: false,
    disciplineScore: 9,
    didRight: "Waited for clear confirmation on M15 before entering.",
    didWrong: "Could have trailed SL tighter near the end.",
    improveNextTime: "Implement an automated trailing stop once 1:2 is hit.",
    mainLesson: "Patience pays off. Waiting for the sweep prevents early stop-outs."
  },

  // Sample 2: Impulsive losing EURUSD long trade taken during CPI news volatility (-1.0R).
  {
    id: "trd_2",
    createdAt: "2026-05-13T09:45:00Z",
    date: "2026-05-13T09:30:00Z",
    session: "New York",
    market: "Forex",
    symbol: "EURUSD",
    tradeType: "Buy",
    strategy: "Breakout",
    timeframe: "M5",
    entryPrice: 1.0850,
    stopLoss: 1.0830,
    takeProfit: 1.0900,
    exitPrice: 1.0830,
    lotSize: 2.0,
    riskAmount: 400.00,
    rewardToRiskRatio: 2.5,
    pnlMoney: -400.00,
    pnlPips: -20.0,
    finalRMultiple: -1.0,
    result: "Loss",
    accountBalanceBefore: 101550.00,
    accountBalanceAfter: 101150.00,
    entryReason: "Aggressive entry on M5 momentum candle.",
    marketStructure: "Choppy",
    trendDirection: "Ranging",
    supportResistanceLevel: "Resistance at 1.0855",
    setupType: "Breakout",
    confirmationUsed: "None, jumped in early",
    newsImpact: "CPI data release volatility",
    slMoved: false,
    partialProfitTaken: false,
    closeType: "SL Hit",
    followedPlan: "No",
    maxDrawdownDuringTrade: -400.00,
    maxProfitDuringTrade: 50.00,
    emotionBefore: "FOMO",
    emotionDuring: "Fear",
    emotionAfter: "Revenge",
    brokeRule: true,
    disciplineScore: 3,
    didRight: "Honored the stop loss, didn't move it wider.",
    didWrong: "Traded during high impact news without waiting for structure to settle.",
    improveNextTime: "Avoid trading 15 mins before/after red folder news.",
    mainLesson: "Never chase momentum on lower timeframes during CPI."
  }
];
