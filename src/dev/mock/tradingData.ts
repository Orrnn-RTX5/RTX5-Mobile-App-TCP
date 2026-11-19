// =============================================================================
// FILE: src/dev/mock/tradingData.ts
//
// WHAT THIS FILE DOES
//   Holds made-up ("mock") trading data for development and demos: prices
//   for 108 symbols, a fake account, fake open trades, fake trade history, a
//   settings menu and a list of broker names.
//   NONE of this is real market data.
//
// WHO USES IT (checked 2026-11-12)
//   No screen uses this data. Five test files import only the PositionItem
//   type through this file (the tradeFlow, liveJournal, positionsMapper,
//   auxiliaryChartTradeOverlays and equity tests).
//
// IMPORTANT
//   Many numbers below are RANDOM. They are made once, when this file is first
//   loaded, so they are different every time the app starts.
//
// TRADING WORDS USED IN THIS FILE
//   Symbol         the name of what is traded, e.g. EURUSD (euro against US dollar).
//   Bid / Ask      Bid is the price you can SELL at. Ask is the price you can
//                  BUY at. Ask is a little higher than Bid.
//   Spread         the gap between Ask and Bid (a cost of trading).
//   Pip            the usual small price step: 0.0001 for most currency pairs,
//                  0.01 for pairs priced in Japanese yen (JPY).
//   Tick / point   the smallest price step; here one tenth of a pip.
//   Digits         how many numbers a price has after the decimal point.
//   Lot / volume   the size of a trade. 1 lot of a currency pair = 100,000 units.
//   Contract size  how many units are in 1 lot.
//   Swap           a fee (or credit) for keeping a trade open overnight.
//   Margin         money the broker holds as a deposit while a trade is open.
//   Volatility     how much and how fast a price moves.
// =============================================================================

// Bring in the two data types from the real app model. "import type" brings
// only the type; it disappears from the built app.
// QuoteItem = one price line of a symbol. PositionItem = one open trade.
import type { QuoteItem, PositionItem } from '../../domain/tradingModels';

// Pass the same two types on, so code can also import them from this file.
export type { QuoteItem, PositionItem } from '../../domain/tradingModels';

/**
 * Core module: tradingData.ts
 */



// ─── Symbol Generator Helpers ─────────────────────────────────────────────────
// rn(min, max) gives a random decimal number between min and max.
// Math.random() gives a number from 0 up to (not including) 1. Multiplying by
// (max - min) stretches it to the size of the range, and "+ min" moves it so
// that it starts at min. Example: rn(1, 3) could give 2.37.
const rn = (min: number, max: number) => Math.random() * (max - min) + min;

/**
 * Builds a fake price line (QuoteItem) for a currency pair.
 * - base, quote:  the two currencies; 'EUR' and 'USD' give 'EURUSD'.
 * - price:        the Bid price to use.
 * - spreadPips:   the gap between Ask and Bid, in pips.
 * - volClass:     how much the price moves: 'high', 'medium' or 'low'.
 *                 If left out, it is 'medium'.
 * - tradeAllowed: may this symbol be traded? If left out, it is false.
 */
function buildForex(base: string, quote: string, price: number, spreadPips: number, volClass: 'high' | 'medium' | 'low' = 'medium', tradeAllowed: boolean = false): QuoteItem {
  // Pairs priced in Japanese yen have big prices (like 151.245), so they use
  // fewer decimals and a bigger pip.
  const isJpy = quote === 'JPY';

  // Decimals: 3 for yen pairs, 5 for all others.
  const digits = isJpy ? 3 : 5;

  // Size of one pip: 10 to the power of -2 (0.01) for yen pairs, and
  // 10 to the power of -4 (0.0001) for all others.
  const pip = Math.pow(10, -(isJpy ? 2 : 4));

  // Real daily ranges are approx 0.5% - 1% for FX
  // Today's high: 0.2% to 0.5% above the price. Today's low: 0.2% to 0.5% below.
  const dailyHigh = price * (1 + rn(0.002, 0.005));
  const dailyLow = price * (1 - rn(0.002, 0.005));

  return {
    symbol: `${base}${quote}`, // e.g. 'EUR' + 'USD' = 'EURUSD'
    bid: price, // the selling price
    ask: price + (spreadPips * pip), // the buying price: Bid plus the spread turned into price
    spread: spreadPips, // the spread, in pips
    digits, // decimals (3 or 5)
    changePct: rn(-0.8, 0.8), // today's change: a random -0.8% to +0.8%
    high: dailyHigh, // today's highest price
    low: dailyLow, // today's lowest price

    // Today's opening price: 0.1% to 0.5% above or below the price.
    // The coin flip (Math.random() > 0.5) chooses up (+1) or down (-1).
    open: price * (1 + (Math.random() > 0.5 ? 1 : -1) * rn(0.001, 0.005)),
    close: price * (1 + rn(-0.006, 0.006)), // last close: within 0.6% of the price
    volume: Math.floor(rn(1000, 20000)), // a random whole number from 1000 to 19999
    contractSize: 100000, // 1 lot = 100,000 units of the base currency
    minVolume: 0.01, // the smallest trade: 0.01 lot
    maxVolume: 100, // the biggest trade: 100 lots
    stepVolume: 0.01, // trade sizes go up in steps of 0.01 lot
    tickSize: pip / 10, // the smallest price step: one tenth of a pip

    // The money value of one tick for 1 lot (one fixed number, for simplicity).
    tickValue: 10, // simplified
    swapLong: rn(-5, -1), // overnight fee for a BUY trade (always a cost here)
    swapShort: rn(-1, 2), // overnight fee or credit for a SELL trade
    marginInitial: 1, // margin settings: simple placeholder numbers
    marginMaintenance: 0.5,
    baseCurrency: base, // the first currency (the one bought or sold)
    profitCurrency: quote, // profit is counted in the second currency
    tradeAllowed, // may it be traded?
    volatilityClass: volClass, // how much the price moves
  };
}

/**
 * Builds a fake price line for a cryptocurrency, e.g. 'BTCUSD'.
 * - sym:          the symbol name.
 * - price:        the Bid price.
 * - tradeAllowed: may it be traded? If left out, it is false.
 * Crypto prices move a lot, so the daily range is wider and the volatility
 * is always 'high'.
 */
function buildCrypto(sym: string, price: number, tradeAllowed: boolean = false): QuoteItem {
  // Today's high and low: 2% to 5% above and below the price.
  const dailyHigh = price * (1 + rn(0.02, 0.05));
  const dailyLow = price * (1 - rn(0.02, 0.05));

  return {
    symbol: sym,
    bid: price,
    ask: price + (price * 0.0005), // Ask is 0.05% above Bid
    spread: 50, // the same spread number for every coin in this mock
    digits: price > 1000 ? 2 : 4, // expensive coins: 2 decimals, cheaper coins: 4
    changePct: rn(-3, 3), // today's change: -3% to +3%
    high: dailyHigh,
    low: dailyLow,
    open: price * (1 + rn(-0.02, 0.02)), // opening price: within 2% of the price

    // A random volume. Coins priced at 1000 or less get 1000 times more,
    // because people trade many more units of cheap coins.
    volume: Math.floor(rn(50, 5000) * (price > 1000 ? 1 : 1000)),
    contractSize: 1, // 1 lot = 1 coin
    swapLong: -20, // overnight fee for a BUY trade
    swapShort: -20, // overnight fee for a SELL trade
    tradeAllowed,
    volatilityClass: 'high', // crypto always counts as fast-moving
  };
}

/**
 * Builds a fake price line for a metal, an energy (oil, gas), a stock index or
 * a company share.
 * - sym:           the symbol name, e.g. 'XAUUSD' (gold).
 * - price:         the Bid price.
 * - spreadPts:     the gap between Ask and Bid, in price units (e.g. 0.25 dollars).
 * - volClass:      how much the price moves: 'high' or 'medium' (default 'medium').
 * - ptsMultiplier: turns spreadPts into "points" for the spread field:
 *                  spread = spreadPts x ptsMultiplier (default 100).
 * - tradeAllowed:  may it be traded? If left out, it is false.
 */
function buildIndexOrMetal(sym: string, price: number, spreadPts: number, volClass: 'high' | 'medium' = 'medium', ptsMultiplier: number = 100, tradeAllowed: boolean = false): QuoteItem {
  return {
    symbol: sym,
    bid: price,
    ask: price + spreadPts, // Ask = Bid + spread (in price units)
    spread: spreadPts * ptsMultiplier, // the spread in points, e.g. 0.25 x 100 = 25
    digits: 2, // 2 decimals
    changePct: rn(-1.5, 1.5), // today's change: -1.5% to +1.5%
    high: price * (1 + rn(0.005, 0.015)), // today's high: 0.5% to 1.5% above
    low: price * (1 - rn(0.005, 0.015)), // today's low: 0.5% to 1.5% below
    open: price * (1 + rn(-0.01, 0.01)), // opening price: within 1%
    volume: Math.floor(rn(5000, 50000)), // a random whole number from 5000 to 49999
    contractSize: 10, // a simple contract size for this mock
    swapLong: -5, // overnight fee for a BUY trade
    swapShort: -2, // overnight fee for a SELL trade
    tradeAllowed,
    volatilityClass: volClass,
  };
}



// A made-up trading account summary (all amounts in US dollars).
// The numbers fit together:
//   equity      = balance + floating          119701.53 - 918.02 = 118783.51
//   freeMargin  = equity - margin             118783.51 - 317.01 = 118466.50
//   marginLevel = equity / margin x 100       about 37469.96 (percent)
export const account = {
  floating: -918.02, // profit or loss of the open trades right now (a loss here)
  currency: 'USD', // the account currency
  balance: 119701.53, // money in the account, not counting open trades
  equity: 118783.51, // balance plus the open profit or loss
  margin: 317.01, // money held as a deposit for the open trades
  freeMargin: 118466.5, // money still free for new trades
  marginLevel: 37469.96, // equity divided by margin, in percent
};

// Ten made-up OPEN trades, all BUY trades on Bitcoin (symbol 'BTCUSDm'; the
// "m" is part of the broker's symbol name).
// Fields: id, symbol, side ('buy' or 'sell'), volume (lots), openPrice (the
// price when the trade was opened), currentPrice (the price now), pnl (profit
// or loss now), swap (overnight fees so far) and openTime (when it was opened).
// The price fell after the trades were opened, so every pnl is a loss:
//   pnl = (currentPrice - openPrice) x volume
//   e.g. (66959.53 - 68299.43) x 0.01 = about -13.39
export const positions: PositionItem[] = [
  { id: '1', symbol: 'BTCUSDm', side: 'buy', volume: 0.01, openPrice: 68299.43, currentPrice: 66959.53, pnl: -13.39, swap: 0, openTime: '2026.02.18 16:44:11' },
  { id: '2', symbol: 'BTCUSDm', side: 'buy', volume: 0.01, openPrice: 68259.19, currentPrice: 66959.53, pnl: -12.99, swap: 0, openTime: '2026.02.18 16:44:11' },
  { id: '3', symbol: 'BTCUSDm', side: 'buy', volume: 0.01, openPrice: 68230.18, currentPrice: 66959.53, pnl: -12.7, swap: 0, openTime: '2026.02.18 16:44:11' },
  { id: '4', symbol: 'BTCUSDm', side: 'buy', volume: 0.01, openPrice: 68204.21, currentPrice: 66959.53, pnl: -12.44, swap: 0, openTime: '2026.02.18 16:44:11' },
  { id: '5', symbol: 'BTCUSDm', side: 'buy', volume: 0.01, openPrice: 68158.63, currentPrice: 66959.53, pnl: -11.99, swap: 0, openTime: '2026.02.18 16:44:11' },
  { id: '6', symbol: 'BTCUSDm', side: 'buy', volume: 0.03, openPrice: 68110.4, currentPrice: 66959.53, pnl: -34.52, swap: 0, openTime: '2026.02.18 16:44:11' },
  { id: '7', symbol: 'BTCUSDm', side: 'buy', volume: 0.03, openPrice: 68073.4, currentPrice: 66959.53, pnl: -33.41, swap: 0, openTime: '2026.02.18 16:44:11' },
  { id: '8', symbol: 'BTCUSDm', side: 'buy', volume: 0.03, openPrice: 68040.52, currentPrice: 66959.53, pnl: -32.43, swap: 0, openTime: '2026.02.18 16:44:11' },
  { id: '9', symbol: 'BTCUSDm', side: 'buy', volume: 0.03, openPrice: 68007.62, currentPrice: 66959.53, pnl: -31.44, swap: 0, openTime: '2026.02.18 16:44:11' },
  { id: '10', symbol: 'BTCUSDm', side: 'buy', volume: 0.03, openPrice: 67971.09, currentPrice: 66959.53, pnl: -30.34, swap: 0, openTime: '2026.02.18 16:44:11' },
];

// The made-up price list: 108 symbols, built with the three helpers above.
// The order of the values in each call:
//   buildForex(base, quote, price, spreadPips, volatility, tradeAllowed)
//   buildIndexOrMetal(symbol, price, spreadPts, volatility, ptsMultiplier, tradeAllowed)
//   buildCrypto(symbol, price, tradeAllowed)
// Values left out at the end use the defaults: volatility 'medium',
// ptsMultiplier 100, tradeAllowed false.
// Example: buildForex('EUR', 'USD', 1.0856, 1.2, 'medium', true) is EURUSD with
// a Bid of 1.0856, a spread of 1.2 pips, medium volatility, and trading allowed.
// Currency codes: EUR euro, USD US dollar, GBP British pound, JPY Japanese yen,
// CHF Swiss franc, AUD Australian dollar, NZD New Zealand dollar,
// CAD Canadian dollar.
export const quotes: QuoteItem[] = [
  // MAJORS (Tradable)
  // The 7 most traded currency pairs. Only EURUSD, GBPUSD and USDJPY may be traded here.
  buildForex('EUR', 'USD', 1.0856, 1.2, 'medium', true),
  buildForex('GBP', 'USD', 1.2642, 1.5, 'medium', true),
  buildForex('USD', 'JPY', 151.245, 1.6, 'medium', true),
  buildForex('USD', 'CHF', 0.8872, 1.8, 'medium', false),
  buildForex('AUD', 'USD', 0.6543, 1.4, 'medium', false),
  buildForex('NZD', 'USD', 0.5988, 1.6, 'medium', false),
  buildForex('USD', 'CAD', 1.3520, 1.4, 'medium', false),

  // MINORS & CROSSES
  // Pairs of two major currencies without the US dollar.
  // Medium volatility and not tradable (the defaults).
  buildForex('EUR', 'GBP', 0.8587, 1.8),
  buildForex('EUR', 'JPY', 164.120, 2.2),
  buildForex('GBP', 'JPY', 191.130, 2.5),
  buildForex('AUD', 'JPY', 98.940, 2.0),
  buildForex('NZD', 'JPY', 90.540, 2.2),
  buildForex('CAD', 'JPY', 111.850, 2.1),
  buildForex('CHF', 'JPY', 170.450, 2.5),
  buildForex('EUR', 'CHF', 0.9632, 2.0),
  buildForex('GBP', 'CHF', 1.1215, 2.5),
  buildForex('EUR', 'AUD', 1.6590, 2.5),
  buildForex('GBP', 'AUD', 1.9320, 3.0),
  buildForex('EUR', 'CAD', 1.4674, 2.5),
  buildForex('GBP', 'CAD', 1.7090, 3.0),
  buildForex('AUD', 'CAD', 0.8845, 2.0),
  buildForex('NZD', 'CAD', 0.8095, 2.2),
  buildForex('EUR', 'NZD', 1.8125, 3.0),
  buildForex('GBP', 'NZD', 2.1110, 3.5),
  buildForex('AUD', 'CHF', 0.5805, 2.2),
  buildForex('NZD', 'CHF', 0.5312, 2.5),

  // EXOTICS (Wider spreads, lower tick volume)
  // The US dollar or the euro against currencies of smaller or emerging economies.
  buildForex('USD', 'TRY', 31.5420, 50, 'low'), // Turkish lira
  buildForex('EUR', 'TRY', 34.2310, 60, 'low'), // Turkish lira
  buildForex('USD', 'ZAR', 18.9450, 45, 'low'), // South African rand
  buildForex('EUR', 'ZAR', 20.5620, 55, 'low'), // South African rand
  buildForex('USD', 'MXN', 16.7840, 30, 'low'), // Mexican peso
  buildForex('USD', 'SEK', 10.4320, 25, 'medium'), // Swedish krona
  buildForex('EUR', 'SEK', 11.3250, 25, 'medium'), // Swedish krona
  buildForex('USD', 'NOK', 10.5620, 25, 'medium'), // Norwegian krone
  buildForex('EUR', 'NOK', 11.4650, 25, 'medium'), // Norwegian krone
  buildForex('USD', 'DKK', 6.8450, 15, 'medium'), // Danish krone
  buildForex('USD', 'CNH', 7.1980, 10, 'medium'), // Chinese yuan (offshore)
  buildForex('USD', 'SGD', 1.3420, 10, 'medium'), // Singapore dollar
  buildForex('USD', 'HKD', 7.8240, 8, 'medium'), // Hong Kong dollar
  buildForex('USD', 'PLN', 3.9850, 30, 'low'), // Polish zloty
  buildForex('USD', 'HUF', 358.450, 40, 'low'), // Hungarian forint
  buildForex('USD', 'CZK', 23.320, 35, 'low'), // Czech koruna
  buildForex('USD', 'ILS', 3.6540, 35, 'low'), // Israeli shekel
  buildForex('USD', 'RUB', 92.540, 80, 'low'), // Russian ruble
  buildForex('USD', 'BRL', 5.0120, 40, 'low'), // Brazilian real
  buildForex('USD', 'INR', 83.245, 10, 'low'), // Indian rupee

  // METALS
  // XAU = gold, XAG = silver, XPT = platinum, XPD = palladium.
  // Gold (XAUUSD) and silver (XAGUSD) may be traded.
  buildIndexOrMetal('XAUUSD', 2384.50, 0.25, 'high', 100, true), // Gold
  buildIndexOrMetal('XAUEUR', 2195.40, 0.35, 'high', 100), // Gold EUR
  buildIndexOrMetal('XAGUSD', 28.45, 0.03, 'medium', 100, true), // Silver
  buildIndexOrMetal('XPTUSD', 985.20, 1.5, 'medium', 100), // Platinum
  buildIndexOrMetal('XPDUSD', 1055.80, 2.5, 'medium', 100), // Palladium
  buildIndexOrMetal('COPPER', 4.542, 0.015, 'medium', 1000), // Copper

  // ENERGIES (Oils)
  // Oil and natural gas. Only USOIL may be traded.
  buildIndexOrMetal('USOIL', 82.45, 0.03, 'high', 100, true), // WTI Crude
  buildIndexOrMetal('UKOIL', 86.75, 0.03, 'high', 100), // Brent Crude
  buildIndexOrMetal('NATGAS', 1.845, 0.005, 'high', 1000), // Natural gas

  // INDICES (World markets)
  // A stock index follows a basket of big companies of one country.
  buildIndexOrMetal('SPX500', 5123.40, 0.4, 'high', 10), // S&P 500
  buildIndexOrMetal('US30', 38945.20, 1.5, 'high', 1),   // Dow Jones
  buildIndexOrMetal('NAS100', 18235.50, 1.0, 'high', 10), // Nasdaq
  buildIndexOrMetal('UK100', 7945.60, 1.0, 'medium', 10), // FTSE 100
  buildIndexOrMetal('GER40', 18345.20, 1.2, 'medium', 10), // DAX
  buildIndexOrMetal('FRA40', 8145.80, 1.0, 'medium', 10), // CAC 40
  buildIndexOrMetal('JPN225', 39545.00, 5.0, 'high', 1), // Nikkei
  buildIndexOrMetal('AUS200', 7845.20, 1.5, 'medium', 10), // ASX 200
  buildIndexOrMetal('HK50', 16845.50, 5.0, 'high', 1), // Hang Seng

  // CRYPTO MAJOR
  // The biggest cryptocurrencies, priced in US dollars. Only BTCUSD may be traded.
  buildCrypto('BTCUSD', 65420.50, true), // Bitcoin
  buildCrypto('ETHUSD', 3450.80), // Ethereum
  buildCrypto('BNBUSD', 594.30), // BNB
  buildCrypto('SOLUSD', 185.40), // Solana
  buildCrypto('XRPUSD', 0.6120), // XRP
  buildCrypto('ADAUSD', 0.5840), // Cardano
  buildCrypto('AVAXUSD', 48.20), // Avalanche
  buildCrypto('DOGEUSD', 0.1850), // Dogecoin
  buildCrypto('LINKUSD', 18.54), // Chainlink
  buildCrypto('DOTUSD', 8.54), // Polkadot

  // CRYPTO MINOR
  // Smaller cryptocurrencies, priced in US dollars. None may be traded.
  buildCrypto('MATICUSD', 0.8950), // Polygon
  buildCrypto('LTCUSD', 98.40), // Litecoin
  buildCrypto('BCHUSD', 684.50), // Bitcoin Cash
  buildCrypto('UNIUSD', 11.20), // Uniswap
  buildCrypto('ATOMUSD', 10.45), // Cosmos
  buildCrypto('XLMUSD', 0.1320), // Stellar
  buildCrypto('ALGOUSD', 0.2340), // Algorand
  buildCrypto('FILUSD', 8.94), // Filecoin
  buildCrypto('NEARUSD', 6.85), // NEAR Protocol
  buildCrypto('ICPUSD', 17.50), // Internet Computer
  buildCrypto('APTUSD', 14.20), // Aptos
  buildCrypto('ARBUSD', 1.45), // Arbitrum
  buildCrypto('OPUSD', 3.12), // Optimism
  buildCrypto('LDOUSD', 2.45), // Lido DAO
  buildCrypto('RNDRUSD', 9.45), // Render
  buildCrypto('STXUSD', 3.20), // Stacks

  // Equities Simulated
  // Shares of big US companies, with made-up prices. None may be traded.
  buildIndexOrMetal('TSLA', 175.40, 0.05, 'high', 100), // Tesla
  buildIndexOrMetal('AAPL', 169.30, 0.03, 'medium', 100), // Apple
  buildIndexOrMetal('NVDA', 875.40, 0.20, 'high', 100), // NVIDIA
  buildIndexOrMetal('MSFT', 425.60, 0.15, 'medium', 100), // Microsoft
  buildIndexOrMetal('AMZN', 185.20, 0.05, 'high', 100), // Amazon
  buildIndexOrMetal('META', 510.40, 0.10, 'high', 100), // Meta (Facebook)
  buildIndexOrMetal('GOOGL', 155.80, 0.03, 'medium', 100), // Alphabet (Google)
  buildIndexOrMetal('NFLX', 625.30, 0.15, 'high', 100), // Netflix

  // Padding
  // Extra crypto symbols that only make the list longer ("padding").
  buildCrypto('IMXUSD', 2.85), // Immutable
  buildCrypto('MKRUSD', 3450), // Maker
  buildCrypto('INJUSD', 32.40), // Injective
  buildCrypto('GRTUSD', 0.35), // The Graph
  buildCrypto('SNXUSD', 3.84), // Synthetix
  buildCrypto('TAOUSD', 580.40), // Bittensor
  buildCrypto('AAVEUSD', 115.40), // Aave
  buildCrypto('RUNEUSD', 7.45), // THORChain
  buildCrypto('QNTUSD', 112.50), // Quant
  buildCrypto('FETUSD', 2.65), // Fetch.ai
];

// Made-up CLOSED trades, for the Positions tab of a History screen.
//   line1:  symbol, side and volume, e.g. 'BTCUSDm sell 0.03'
//   line2:  opening price → closing price
//   time:   date and time of the trade (year.month.day hours:minutes:seconds)
//   profit: the result in US dollars (a minus sign means a loss)
// For a SELL trade: profit = (open price - close price) x volume,
//   e.g. (67369.64 - 67264.10) x 0.03 = about 3.17
export const historyPositions = [
  { id: 'hp1', line1: 'BTCUSDm sell 0.03', line2: '67369.64 → 67264.10', time: '2026.02.18 16:05:27', profit: 3.17 },
  { id: 'hp2', line1: 'BTCUSDm sell 0.01', line2: '67334.14 → 67264.12', time: '2026.02.18 16:05:28', profit: 0.7 },
  { id: 'hp3', line1: 'BTCUSDm sell 0.01', line2: '67293.08 → 67302.14', time: '2026.02.18 16:05:29', profit: -0.09 },
  { id: 'hp4', line1: 'BTCUSDm sell 0.01', line2: '67279.08 → 67222.14', time: '2026.02.18 16:05:30', profit: 0.57 },
  { id: 'hp5', line1: 'BTCUSDm sell 0.01', line2: '67241.27 → 67196.12', time: '2026.02.18 16:05:32', profit: 0.45 },
  { id: 'hp6', line1: 'BTCUSDm sell 0.01', line2: '67207.66 → 67204.81', time: '2026.02.18 16:05:33', profit: 0.03 },
  { id: 'hp7', line1: 'BTCUSDm sell 0.01', line2: '67239.18 → 67102.25', time: '2026.02.18 16:09:40', profit: 1.37 },
];

// Made-up past ORDERS, for the Orders tab of a History screen.
//   line1:  symbol and side
//   line2:  volume numbers and how it was filled ('at market' = at the
//           current price)
//   status: 'filled' means the order was carried out
//   profit: the result in US dollars
export const historyOrders = [
  { id: 'ho1', line1: 'BTCUSDm buy', line2: '0.01 / 0.01 at market', time: '2026.02.18 16:09:42', status: 'filled', profit: 2.45 },
  { id: 'ho2', line1: 'BTCUSDm sell', line2: '0.01 / 0.01 at market', time: '2026.02.18 16:09:44', status: 'filled', profit: -1.12 },
  { id: 'ho3', line1: 'BTCUSDm buy', line2: '0.11 / 0.11 at market', time: '2026.02.18 16:09:45', status: 'filled', profit: 5.87 },
  { id: 'ho4', line1: 'BTCUSDm sell', line2: '0.01 / 0.01 at market', time: '2026.02.18 16:10:01', status: 'filled', profit: -0.34 },
  { id: 'ho5', line1: 'BTCUSDm buy', line2: '0.11 / 0.11 at market', time: '2026.02.18 16:11:01', status: 'filled', profit: 3.21 },
];

// Made-up DEALS (single buy or sell executions), for the Deals tab of a
// History screen.
//   'in'  = a deal that OPENS a trade. There is no profit yet, so profit is null.
//   'out' = a deal that CLOSES a trade. Now the profit is known.
export const historyDeals = [
  { id: 'hd1', line1: 'BTCUSDm buy,in', line2: '0.11 at 67072.95', time: '2026.02.18 16:09:45', profit: null },
  { id: 'hd2', line1: 'BTCUSDm sell,in', line2: '0.01 at 67106.26', time: '2026.02.18 16:10:01', profit: null },
  { id: 'hd3', line1: 'BTCUSDm buy,out', line2: '0.01 at 66996.70', time: '2026.02.18 16:12:46', profit: 1.36 },
  { id: 'hd4', line1: 'BTCUSDm buy,out', line2: '0.01 at 66984.70', time: '2026.02.18 16:12:47', profit: 1.21 },
  { id: 'hd5', line1: 'BTCUSDm buy,out', line2: '0.01 at 66977.53', time: '2026.02.18 16:12:49', profit: 0.87 },
];

// The rows of a made-up settings menu.
//   id:    the internal name used in code
//   label: the text shown on the row
//   sub:   small extra text under the label ('' = none)
// Note: "Calender" is a misspelling of "Calendar".
export const settingsMenu = [
  { id: 'new-account', label: 'New Account', sub: '' },
  { id: 'tradays', label: 'Economic Calender', sub: 'Economic Calender' },
  { id: 'interface', label: 'Language Preference', sub: 'English' },
  { id: 'charts', label: 'Charts', sub: '' },
  { id: 'journal', label: 'Journal', sub: '' },
  { id: 'settings', label: 'Settings', sub: '' },
];

// Names of broker companies, for a made-up "choose your broker" list.
export const brokers = [
  'Exness Technologies Ltd',
  'GTC Global Trade Capital Co. Limited',
  'Trade Securities Limited',
  'GTC Global SA (Pty) Ltd',
  'Flexy Markets Limited',
  'Ascends Global Markets Limited',
  'Equiti Brokerage (Seychelles) Limited',
  'Swissquote Bank SA',
  'FP Markets LLC',
  'Vantage International Group Limited',
  'AMarkets LLC',
  'MetaQuotes Ltd.',
];
