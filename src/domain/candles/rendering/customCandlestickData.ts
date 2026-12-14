// =============================================================================
// FILE: src/domain/candles/rendering/customCandlestickData.ts
//
// Zero-dependency OHLC candle color mapper shared by both Web (`customCandlestickSeries.ts`)
// and Native chart previews (`chartPreviewShared.ts`). Keeping this pure helper
// separate from `customCandlestickSeries.ts` ensures native Android & iOS bundles
// never pull the web-only `lightweight-charts` (~185 KB) package into Hermes `.hbc`.
// =============================================================================

export type RTX5CustomCandlestickDatum = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  color?: string;
};

export type MapRTX5CustomCandlesArgs = {
  candles: Array<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
  }>;
  bullishColor: string;
  bearishColor: string;
};

// Tags each OHLC candle with its bullish or bearish color for the custom series.
export const mapCandlesToRTX5CustomCandlestickData = ({
  candles,
  bullishColor,
  bearishColor,
}: MapRTX5CustomCandlesArgs): RTX5CustomCandlestickDatum[] =>
  candles.map((candle) => ({
    ...candle,
    color: candle.close >= candle.open ? bullishColor : bearishColor,
  }));
