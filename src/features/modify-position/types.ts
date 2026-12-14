// Types for the Modify Position / Pending Order modal.
// Broker precision fields stay optional and may be null/undefined when the
// broker catalog has not supplied them yet; never guess them per symbol.

export interface ModifyPositionTarget {
  id: number;
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType?: string;
  volume: number;
  openPrice: number;
  limitPrice?: number | null;
  sl: number;
  tp: number;
  expiry?: number | null;
  timeInForce?: 'GTC' | 'DAY' | 'GTD';
  stateVersion?: number;
  comment?: string;
  digits?: number;
  tickSize?: number;
  stopsLevel?: number;
  volumeStep?: number;
  minVolume?: number;
  maxVolume?: number;
  contractSize?: number;
  contractUnit?: string;
  description?: string;
  pnl?: number;
  pnlReported?: boolean;
  swap?: number;
  currentPrice?: number;
  tickValue?: number;
}

export type ModifyPositionModalKind = 'position' | 'pending-order';

export type ModifyPositionDialogMode = 'modify' | 'close';

export type PendingExpiryMode = 'GTC' | 'DAY' | 'GTD';

export interface ModifyPositionModalProps {
  isOpen: boolean;
  kind?: ModifyPositionModalKind;
  initialMode?: ModifyPositionDialogMode;
  position: ModifyPositionTarget | null;
  onClose: (
    modifiedSl?: number,
    modifiedTp?: number,
    modifiedComment?: string,
  ) => void;
  onClosePosition?: (
    ticketId: number,
    partialVolume?: number,
  ) => Promise<boolean> | boolean | void;
  sessionScope?: string;
  initialFocusProtection?: 'sl' | 'tp' | null;
}

export interface TickSample {
  bid: number;
  ask: number;
  timestamp: number;
}

export interface TradeValidationQuote {
  bid: number;
  ask: number;
  feedActivityMs: number;
}

export interface DomLevel {
  price: number;
  formattedPrice: string;
  volume: number;
  formattedVolume: string;
  intensity: number;
  isBest: boolean;
}

export interface BrokerSymbolConstraints {
  digits: number | null;
  tickSize: number | null;
  stopsLevel: number | null;
  volumeStep: number | null;
  minVolume: number | null;
  maxVolume: number | null;
  contractSize: number | null;
  contractUnit: string | null;
  description: string | null;
}

export interface SavedPositionLevels {
  sl: number;
  tp: number;
  comment: string;
}
