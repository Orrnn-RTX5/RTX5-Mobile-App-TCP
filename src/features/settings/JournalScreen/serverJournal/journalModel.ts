/**
 * Server journal model: a port of the RTX5 web terminal Journal
 * (`JournalTab.tsx`, `journalApi.normalizeJournalResponse`,
 * `orderLatencyTelemetry.ts`). Pure functions only, so every rule below is
 * covered by unit tests against the web terminal's vectors.
 */
import {
  resolveOrderSampleLatencyMs,
  type OrderLatencySample,
  type OrderTerminalStatus,
} from '../../../../state/orderLatencyTelemetry';

// ---------------------------------------------------------------------------
// Data model
// ---------------------------------------------------------------------------

export type JournalLogEntry = {
  id?: string | number;

  /** Order latency in ms. Absent means unknown; never substitute 0. */
  latency_ms?: number;

  /** Optional millisecond epoch timestamp for ms-precision sorting. */
  datetime_ms?: number;
  client_order_id?: string | number;
  request_id?: string | number;
  order_ticket?: string | number;
  position_ticket?: string | number;

  /** 0 = OK; any other value is an error. */
  code: number;
  code_text: string;
  type: number;
  type_text: string;

  /** Unix time in SECONDS. */
  datetime: number;
  source: string;
  message: string;

  /**
   * Only on a row produced by `collapseRepeatedJournalRows`: how many adjacent
   * identical server rows it stands for (>= 2). The row itself is the newest.
   */
  repeat_count?: number;

  /** Millisecond epoch time of the oldest row in the collapsed run. */
  repeat_since_ms?: number;
};

export type JournalResponse = { count: number; logs: JournalLogEntry[] };

export const JOURNAL_TYPES = [
  { value: 0, label: 'All' },
  { value: 1, label: 'Config' },
  { value: 2, label: 'System' },
  { value: 3, label: 'Network' },
  { value: 4, label: 'History' },
  { value: 5, label: 'User' },
  { value: 6, label: 'Trade' },
  { value: 7, label: 'API' },
  { value: 8, label: 'Notify' },
] as const;

export const LOG_TYPES = JOURNAL_TYPES;

/** Dropdown order: Full (default), Standard, Errors. */
export const JOURNAL_MODES = [
  { value: 2, label: 'Full' },
  { value: 0, label: 'Standard' },
  { value: 1, label: 'Errors' },
] as const;

export const LOG_MODES = JOURNAL_MODES;

/** Canonical quick time ranges matching the desktop/web terminal. */
export const TIME_RANGES: { label: string; hours: number }[] = [
  { label: '2h', hours: 2 },
  { label: 'Today', hours: 24 },
  { label: 'Week', hours: 24 * 7 },
  { label: 'All', hours: 0 },
];

/** Rolling windows back from now; 0 = no time filter. "Today" is rolling 24 h. */
export const JOURNAL_TIME_RANGES = [
  { label: '1h', hours: 1 },
  { label: '2h', hours: 2 },
  { label: '3h', hours: 3 },
  { label: '6h', hours: 6 },
  { label: '12h', hours: 12 },
  { label: 'Today', hours: 24 },
  { label: 'Week', hours: 168 },
  { label: 'Month', hours: 720 },
  { label: 'All', hours: 0 },
] as const;

export const JOURNAL_DEFAULT_MODE = 2;
export const JOURNAL_DEFAULT_TYPE = 0;
export const JOURNAL_TRADE_TYPE = 6;
export const JOURNAL_ERRORS_MODE = 1;
export const TERMINAL_SAMPLE_LIMIT = 200;

// ---------------------------------------------------------------------------
// Normalization (§3.4, §3.5)
// ---------------------------------------------------------------------------

type PlainObject = Record<string, unknown>;

const isPlainObject = (value: unknown): value is PlainObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const num = (value: unknown): number => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
};

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));

const optLatency = (value: unknown): number | undefined => {
  let parsed: number;
  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string' && value.trim() !== '') {
    parsed = Number(value);
  } else {
    return undefined;
  }

  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
};

const optId = <K extends string>(key: K, value: unknown): Partial<Record<K, string | number>> => {
  if (typeof value === 'string') return { [key]: value } as Record<K, string>;
  if (typeof value === 'number' && Number.isFinite(value)) return { [key]: value } as Record<K, number>;
  return {};
};

const journalDurationToMilliseconds = (value: string, unit: string): number => {
  const duration = Number(value);
  switch (unit.toLowerCase()) {
    case 'ns':
      return duration / 1_000_000;
    case 'µs':
    case 'μs':
    case 'us':
      return duration / 1_000;
    case 's':
      return duration * 1_000;
    default:
      return duration;
  }
};

const GATEWAY_RESULT =
  /^(Order\s+(?:(?:buy|sell)\s+\S+\s+\S+\s+(?:filled|executed|completed|succeeded)|close\s+\S+\s+\S+\s+\S+\s+(?:filled|executed|completed|succeeded))|Position\s+(?:.*?\s+)?opened|Close\s+(?:buy|sell)\s+\S+\s+ticket\s+\S+\s+profit\s+\S+|Modify\s+\S+\s+ticket\s+\S+)\s+in\s+(\d+(?:\.\d+)?)(ns|[µμu]s|ms|s)$/i;

const GATEWAY_TIMING =
  /^(Timing\s+(?:(?:buy|sell)\s+\S+\s+\S+|close\s+\S+\s+\S+\s+\S+)):\s+.*\btotal\s+(\d+(?:\.\d+)?)(ns|[µμu]s|ms|s)$/i;

const GATEWAY_API_RESULT =
  /^((?:GET|POST|PUT|PATCH|DELETE)\s+\S+\s+ok)\s+in\s+(\d+(?:\.\d+)?)(ns|[µμu]s|ms|s)$/i;

/**
 * Moves a Gateway trade duration from the message into latency. Only the two
 * anchored shapes qualify, so a duration inside a rejection (quote age) is
 * never shown as order latency.
 */
export function gatewayTiming(
  typeText: string,
  source: string,
  message: string,
): { message: string; latencyMs: number } | undefined {
  const normalizedSource = source.trim().toLowerCase();
  if (normalizedSource !== 'gateway') {
    return undefined;
  }

  const normalizedType = typeText.trim().toLowerCase();
  if (normalizedType === 'api') {
    const apiMatch = GATEWAY_API_RESULT.exec(message);

    return apiMatch
      ? { message: apiMatch[1], latencyMs: journalDurationToMilliseconds(apiMatch[2], apiMatch[3]) }
      : undefined;
  }

  if (normalizedType !== 'trade') {
    return undefined;
  }

  const match = GATEWAY_RESULT.exec(message) ?? GATEWAY_TIMING.exec(message);

  return match
    ? { message: match[1], latencyMs: journalDurationToMilliseconds(match[2], match[3]) }
    : undefined;
}

const TRAILING_DURATION = /^([\s\S]*\S)\s+in\s+(\d+(?:\.\d+)?)(ns|[µμu]s|ms|s)$/i;

/** One step of a printed duration in ms, e.g. "853µs" -> 0.001, "1.42ms" -> 0.01. */
const printedDurationStepMs = (digits: string, unit: string): number => {
  const decimals = digits.includes('.') ? digits.length - digits.indexOf('.') - 1 : 0;
  return journalDurationToMilliseconds('1', unit) / 10 ** decimals;
};

/**
 * The gateway's timed writers (`WriteTerminalJournalTimed`) append
 * " in <duration>" to the message and store the same duration as `latency_ms`.
 * A suffix that restates the row's own latency only repeats the Latency
 * column, so it is removed, whatever the message shape. A trailing duration
 * that differs from the row's latency is message text and stays.
 */
export function stripRestatedLatency(message: string, latencyMs: number | undefined): string {
  if (latencyMs === undefined) return message;
  const match = TRAILING_DURATION.exec(message);
  if (!match) return message;
  const printedMs = journalDurationToMilliseconds(match[2], match[3]);

  // The gateway truncates to whole ns/µs and rounds ms to two decimals.
  return Math.abs(printedMs - latencyMs) <= printedDurationStepMs(match[2], match[3])
    ? match[1]
    : message;
}

export function normalizeJournalResponse(raw: unknown): JournalResponse {
  const payload = isPlainObject(raw) && !Array.isArray(raw.logs) && isPlainObject(raw.data)
    ? raw.data
    : raw;

  if (!isPlainObject(payload) || !Array.isArray(payload.logs)) {
    throw new Error('Invalid Journal API response');
  }

  const rawLogs = payload.logs;
  const logs: JournalLogEntry[] = [];
  for (let i = 0; i < rawLogs.length; i += 1) {
    const log = rawLogs[i];
    if (!isPlainObject(log)) continue;

    const typeText = text(log.type_text);
    const source = text(log.source);
    const message = text(log.message);
    const gateway = gatewayTiming(typeText, source, message);

    // The canonical field wins over a parsed suffix.
    const canonicalLatency = optLatency(log.latency_ms ?? log.duration_ms ?? log.elapsed_ms);
    const latency = canonicalLatency ?? gateway?.latencyMs;
    const rawDatetime = num(log.datetime);
    const datetimeSec = rawDatetime > 1e11 ? Math.floor(rawDatetime / 1000) : Math.floor(rawDatetime);
    const explicitDatetimeMs = optLatency(log.datetime_ms ?? log.timestamp_ms ?? log.time_ms);
    const fractionalDatetimeMs = rawDatetime > 0 && rawDatetime <= 1e11 && !Number.isInteger(rawDatetime)
      ? Math.round(rawDatetime * 1000)
      : (rawDatetime > 1e11 ? Math.round(rawDatetime) : undefined);

    const parsedCreatedAtMs = typeof log.created_at === 'string' && log.created_at.trim() !== ''
      ? Date.parse(log.created_at)
      : Number.NaN;

    const datetimeMs = explicitDatetimeMs !== undefined && explicitDatetimeMs > 0
      ? Math.round(explicitDatetimeMs)
      : (fractionalDatetimeMs !== undefined
        ? fractionalDatetimeMs
        : (Number.isFinite(parsedCreatedAtMs) && parsedCreatedAtMs > 0 ? parsedCreatedAtMs : undefined));

    const entry: JournalLogEntry = {
      code: num(log.code),
      code_text: text(log.code_text),
      type: num(log.type),
      type_text: typeText,
      datetime: datetimeSec,
      source,

      // The suffix is removed even when the canonical latency won.
      message: gateway?.message ?? stripRestatedLatency(message, canonicalLatency),
    };

    const idVal = optId('id', log.id).id;
    if (idVal !== undefined) entry.id = idVal;
    if (latency !== undefined) entry.latency_ms = latency;
    if (datetimeMs !== undefined) entry.datetime_ms = datetimeMs;
    const clientOrderId = optId('client_order_id', log.client_order_id).client_order_id;
    if (clientOrderId !== undefined) entry.client_order_id = clientOrderId;
    const requestId = optId('request_id', log.request_id).request_id;
    if (requestId !== undefined) entry.request_id = requestId;
    const orderTicket = optId('order_ticket', log.order_ticket).order_ticket;
    if (orderTicket !== undefined) entry.order_ticket = orderTicket;
    const positionTicket = optId('position_ticket', log.position_ticket).position_ticket;
    if (positionTicket !== undefined) entry.position_ticket = positionTicket;

    logs.push(entry);
  }

  const count = Number(payload.count);

  return { count: Number.isFinite(count) ? count : logs.length, logs };
}

// ---------------------------------------------------------------------------
// Formatting (§9.3, §9.6)
// ---------------------------------------------------------------------------

const pad2 = (value: number) => String(value).padStart(2, '0');
const pad3 = (value: number) => String(value).padStart(3, '0');

/** Device-local "MM/DD/YY HH:mm:ss"; `datetime` is in seconds. */
export function formatJournalDateTime(datetime: number): string {
  if (!datetime) return '—';
  const date = new Date(datetime * 1000);
  if (Number.isNaN(date.getTime())) return '—';

  return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}/${pad2(date.getFullYear() % 100)} `
    + `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/**
 * Web-terminal table timestamp format: "YYYY.MM.DD HH:mm:ss.SSS"
 * (e.g. "2026.11.07 15:24:49.853").
 */
export function formatJournalTableDateTime(
  entryOrSeconds: Pick<JournalLogEntry, 'datetime' | 'datetime_ms' | 'id'> | number,
): string {
  const datetimeSec = typeof entryOrSeconds === 'number' ? entryOrSeconds : entryOrSeconds.datetime;
  const datetimeMs = typeof entryOrSeconds === 'number' ? undefined : entryOrSeconds.datetime_ms;
  let epochMs = 0;
  if (typeof datetimeMs === 'number' && Number.isFinite(datetimeMs) && datetimeMs > 0) {
    epochMs = Math.round(datetimeMs);
  } else if (typeof datetimeSec === 'number' && Number.isFinite(datetimeSec) && datetimeSec > 0) {
    epochMs = Math.round(datetimeSec > 1e11 ? datetimeSec : datetimeSec * 1000);
  }

  if (!epochMs) return '—';
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) return '—';

  return `${date.getFullYear()}.${pad2(date.getMonth() + 1)}.${pad2(date.getDate())} `
    + `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}.${pad3(date.getMilliseconds())}`;
}

/** Two decimals max, trailing zeros dropped, JS toFixed rounding; unknown → "—". */
export function formatLatency(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  const rounded = Number(value.toFixed(2));
  return `${Object.is(rounded, -0) ? 0 : rounded} ms`;
}

export function formatVolume(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(Number(value.toFixed(8))) : '';
}

export const formatJournalCode = (log: JournalLogEntry): string =>
  log.code_text || (log.code === 0 ? 'OK' : String(log.code));

export const formatJournalType = (log: JournalLogEntry): string => log.type_text || 'All';

export type JournalTypeTone = 'strong' | 'muted' | 'faint';

/** System / User / Trade are strong; All is faint; everything else muted. */
export function journalTypeTone(log: JournalLogEntry): JournalTypeTone {
  const label = formatJournalType(log).trim().toLowerCase();
  if (label === 'system' || label === 'user' || label === 'trade') return 'strong';
  if (label === 'all') return 'faint';

  return 'muted';
}

/** The message as shown in the table: a collapsed run carries its repeat count. */
export const formatJournalMessage = (log: JournalLogEntry): string =>
  typeof log.repeat_count === 'number' && log.repeat_count > 1
    ? `${log.message} (×${log.repeat_count})`
    : log.message;

const sanitizeCell = (value: string) => value.replace(/[\t\r\n]+/g, ' ').trim();

export const JOURNAL_TSV_HEADER = 'Time\tCode\tType\tSource\tLatency\tMessage';

export function buildJournalTsv(rows: readonly JournalLogEntry[]): string {
  const lines = rows.map((log) => [
    formatJournalDateTime(log.datetime),
    formatJournalCode(log),
    formatJournalType(log),
    log.source,
    formatLatency(log.latency_ms),
    formatJournalMessage(log),
  ].map((cell) => sanitizeCell(cell)).join('\t'));

  return [JOURNAL_TSV_HEADER, ...lines].join('\n');
}

/** Stable, unique row keys; message text is never used (identical fills can share a second). */
export function journalRowKeys(rows: readonly JournalLogEntry[]): string[] {
  const seen = new Map<string, number>();

  return rows.map((log, index) => {
    const base = String(
      log.id ?? log.client_order_id ?? log.request_id ?? log.position_ticket ?? log.order_ticket
        ?? `${log.datetime}-${log.code}-${log.type}-${index}`,
    );

    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);

    return count === 0 ? base : `${base}#${count}`;
  });
}

// ---------------------------------------------------------------------------
// Local "Terminal" rows and merge (§6)
// ---------------------------------------------------------------------------

const TERMINAL_STATUSES: readonly OrderTerminalStatus[] = ['filled', 'rejected', 'expired', 'failed'];

export function scopedPlacementTerminalSamples(
  samples: readonly OrderLatencySample[],
  scope: string,
): OrderLatencySample[] {
  const seen = new Set<string>();

  return samples
    .filter((sample) => sample.phase === 'placement_terminal'
      && sample.sessionScope === scope
      && sample.terminalStatus !== undefined
      && TERMINAL_STATUSES.includes(sample.terminalStatus)
      && typeof sample.totalMs === 'number'
      && Number.isFinite(sample.totalMs)
      && sample.totalMs >= 0)
    .sort((a, b) => b.sequence - a.sequence)
    .filter((sample) => {
      // Latest sample per order attempt only.
      const key = sample.clientOrderId
        ? `${sample.sessionScope}:${sample.clientOrderId}`
        : `sequence:${sample.sequence}`;

      if (seen.has(key)) return false;
      seen.add(key);

      return true;
    });
}

const STATUS_PREFIX: Record<OrderTerminalStatus, string> = {
  filled: 'Order executed',
  rejected: 'Order rejected',
  expired: 'Order expired',
  failed: 'Order failed',
};

export function localJournalRow(sample: OrderLatencySample): JournalLogEntry {
  const status = sample.terminalStatus ?? 'failed';
  const subject = [sample.side, sample.symbol, formatVolume(sample.volume)].filter(Boolean).join(' ');
  const details = [sample.errorCode, sample.errorMessage]
    .filter((value, index, all): value is string =>
      typeof value === 'string' && value.trim() !== '' && all.indexOf(value) === index)
    .join(': ');

  const filled = status === 'filled';

  return {
    id: `local-order-${sample.clientOrderId || sample.traceId}-${sample.sequence}`,
    ...(sample.clientOrderId ? { client_order_id: sample.clientOrderId } : {}),
    latency_ms: resolveOrderSampleLatencyMs(sample),
    code: filled ? 0 : 1,
    code_text: filled ? 'OK' : (sample.errorCode || status.toUpperCase()),
    type: JOURNAL_TRADE_TYPE,
    type_text: 'Trade',
    datetime: Math.floor(sample.recordedAtEpochMs / 1000),
    source: 'Terminal',
    message: `${STATUS_PREFIX[status]}${subject ? ` ${subject}` : ''}${details ? `: ${details}` : ''}`,
  };
}

export function serverTerminalStatus(log: JournalLogEntry): OrderTerminalStatus | null {
  if (log.type !== JOURNAL_TRADE_TYPE && log.type_text.trim().toLowerCase() !== 'trade') return null;
  const haystack = `${log.code_text} ${log.message}`.toLowerCase();

  // The gateway's terminal order statuses are filled, succeeded, rejected and expired.
  if (/\b(filled|executed|completed|succeeded)\b/.test(haystack)) return 'filled';
  if (/\b(rejected|denied)\b/.test(haystack)) return 'rejected';
  if (/\b(expired|timed out|timeout)\b/.test(haystack)) return 'expired';
  if (/\b(failed|error)\b/.test(haystack)) return 'failed';

  return null;
}

/**
 * Server rows are authoritative. A local sample only claims a server row by
 * EXACT client_order_id; it enriches a missing latency when both sides agree
 * on the outcome, and is otherwise dropped in favour of the server row.
 */
export function mergeJournalRows(
  serverLogs: readonly JournalLogEntry[],
  samples: readonly OrderLatencySample[],
): JournalLogEntry[] {
  const merged = serverLogs.map((log) => ({ ...log }));
  const claimed = new Set<number>();
  const local: JournalLogEntry[] = [];
  for (const sample of samples) {
    const index = merged.findIndex((log, idx) => !claimed.has(idx)
      && Boolean(sample.clientOrderId)
      && log.client_order_id !== undefined
      && String(log.client_order_id).trim() === sample.clientOrderId
      && serverTerminalStatus(log) !== null);

    if (index < 0) {
      local.push(localJournalRow(sample));
      continue;
    }

    claimed.add(index);
    if (merged[index].latency_ms === undefined && serverTerminalStatus(merged[index]) === sample.terminalStatus) {
      merged[index] = { ...merged[index], latency_ms: resolveOrderSampleLatencyMs(sample) };
    }
  }

  // Array.prototype.sort is stable: on a same-second tie local rows stay first.
  return [...local, ...merged].sort((a, b) => b.datetime - a.datetime);
}

const HEURISTIC_MATCH_WINDOW_SECONDS = 15;

export function parseServerTradeJournalDescriptor(
  log: JournalLogEntry,
): { side?: 'buy' | 'sell'; symbol?: string; volume?: number } | null {
  if (log.type !== JOURNAL_TRADE_TYPE && log.type_text.trim().toLowerCase() !== 'trade') {
    return null;
  }

  const match = log.message.match(/\b(buy|sell)\s+([A-Za-z0-9._-]+)\s+(\d+(?:\.\d+)?)\b/i);
  if (!match) return null;
  const side = match[1].toLowerCase() as 'buy' | 'sell';
  const symbol = match[2].toUpperCase();
  const volume = Number(match[3]);

  return {
    side,
    symbol,
    ...(Number.isFinite(volume) ? { volume } : {}),
  };
}

/**
 * 2-pass local + server trade journal reconciliation:
 * Pass 1: exact client_order_id match.
 * Pass 2: 15-second heuristic match on terminalStatus + symbol + side + volume.
 */
export function mergeTerminalTradeJournalLogs(
  serverLogs: readonly JournalLogEntry[],
  samples: readonly OrderLatencySample[],
  sessionScope?: string,
): JournalLogEntry[] {
  const scoped = sessionScope
    ? scopedPlacementTerminalSamples(samples, sessionScope)
    : samples;

  // Fast path: when there are no local trade samples to reconcile, avoid cloning
  // every server row and skip O(N log N) sorting if already descending-sorted.
  if (scoped.length === 0) {
    let alreadySorted = true;
    for (let i = 1; i < serverLogs.length; i += 1) {
      const prevMs = serverLogs[i - 1].datetime_ms ?? serverLogs[i - 1].datetime * 1000;
      const currMs = serverLogs[i].datetime_ms ?? serverLogs[i].datetime * 1000;
      if (prevMs < currMs) {
        alreadySorted = false;
        break;
      }
    }

    const copy = serverLogs.slice();
    if (!alreadySorted) {
      copy.sort((a, b) => (b.datetime_ms ?? b.datetime * 1000) - (a.datetime_ms ?? a.datetime * 1000));
    }

    return copy;
  }

  const merged = serverLogs.slice();
  const claimed = new Set<number>();
  const local: JournalLogEntry[] = [];

  // Index terminal server rows by client_order_id for O(1) Pass 1 lookup.
  const indicesByClientOrderId = new Map<string, number[]>();
  const terminalStatusCache = new Array<ReturnType<typeof serverTerminalStatus> | undefined>(merged.length);
  const getTerminalStatus = (idx: number) => {
    let cached = terminalStatusCache[idx];
    if (cached === undefined) {
      cached = serverTerminalStatus(merged[idx]);
      terminalStatusCache[idx] = cached;
    }

    return cached;
  };

  for (let i = 0; i < merged.length; i += 1) {
    const rawCid = merged[i].client_order_id;
    if (rawCid !== undefined) {
      const cid = String(rawCid).trim();
      if (cid !== '' && getTerminalStatus(i) !== null) {
        const list = indicesByClientOrderId.get(cid);
        if (list) list.push(i);
        else indicesByClientOrderId.set(cid, [i]);
      }
    }
  }

  for (const sample of scoped) {
    let index = -1;
    if (sample.clientOrderId) {
      const candidates = indicesByClientOrderId.get(sample.clientOrderId);
      if (candidates) {
        for (let c = 0; c < candidates.length; c += 1) {
          if (!claimed.has(candidates[c])) {
            index = candidates[c];
            break;
          }
        }
      }
    }

    if (index < 0 && sample.symbol && sample.side) {
      const sampleSeconds = Math.floor(sample.recordedAtEpochMs / 1000);
      const targetSymbol = sample.symbol.trim().toUpperCase();
      for (let idx = 0; idx < merged.length; idx += 1) {
        if (claimed.has(idx)) continue;
        const log = merged[idx];
        if (log.client_order_id !== undefined && String(log.client_order_id).trim() !== '') {
          continue;
        }

        const status = getTerminalStatus(idx);
        if (!status || status !== sample.terminalStatus) continue;
        if (Math.abs(log.datetime - sampleSeconds) > HEURISTIC_MATCH_WINDOW_SECONDS) continue;
        const descriptor = parseServerTradeJournalDescriptor(log);
        if (!descriptor) continue;
        if (descriptor.side !== sample.side || descriptor.symbol !== targetSymbol) continue;
        if (
          typeof sample.volume === 'number' &&
          typeof descriptor.volume === 'number' &&
          Math.abs(sample.volume - descriptor.volume) > 1e-6
        ) {
          continue;
        }

        index = idx;
        break;
      }
    }

    if (index < 0) {
      local.push(localJournalRow(sample));
      continue;
    }

    claimed.add(index);
    if (
      merged[index].latency_ms === undefined &&
      getTerminalStatus(index) === sample.terminalStatus
    ) {
      merged[index] = { ...merged[index], latency_ms: resolveOrderSampleLatencyMs(sample) };
    }
  }

  return [...local, ...merged].sort((a, b) => {
    const bMs = b.datetime_ms ?? b.datetime * 1000;
    const aMs = a.datetime_ms ?? a.datetime * 1000;
    return bMs - aMs;
  });
}

// ---------------------------------------------------------------------------
// Client-side filters (§7)
// ---------------------------------------------------------------------------

export type JournalFilterInput = {
  timeRangeHours: number;
  type: number;
  mode: number;
  search: string;

  /** Only once the response for the current Type/Mode is in. */
  responseMatchesRequest: boolean;
  nowMs: number;
};

export function filterJournalRows(
  rows: readonly JournalLogEntry[],
  input: JournalFilterInput,
): JournalLogEntry[] {
  let result = rows as JournalLogEntry[];
  if (input.timeRangeHours > 0) {
    const cutoff = Math.floor(input.nowMs / 1000) - input.timeRangeHours * 3600;
    result = result.filter((log) => log.datetime >= cutoff);
  }

  if (input.responseMatchesRequest && input.type !== JOURNAL_DEFAULT_TYPE) {
    result = result.filter((log) => log.type === input.type);
  }

  if (input.responseMatchesRequest && input.mode === JOURNAL_ERRORS_MODE) {
    result = result.filter((log) => log.code !== 0);
  }

  if (input.search.trim() !== '') {
    const query = input.search.toLowerCase();
    result = result.filter((log) => log.message.toLowerCase().includes(query)
      || log.source.toLowerCase().includes(query));
  }

  return result;
}

// ---------------------------------------------------------------------------
// Repeated rows
// ---------------------------------------------------------------------------

/** A row with a latency or an order identity is one distinct event. */
const isRepeatableJournalRow = (log: JournalLogEntry): boolean =>
  log.latency_ms === undefined
  && log.client_order_id === undefined
  && log.request_id === undefined
  && log.order_ticket === undefined
  && log.position_ticket === undefined;

const isSameJournalLine = (a: JournalLogEntry, b: JournalLogEntry): boolean =>
  a.code === b.code
  && a.code_text === b.code_text
  && a.type === b.type
  && a.type_text === b.type_text
  && a.source === b.source
  && a.message === b.message;

const journalRowEpochMs = (log: JournalLogEntry): number => log.datetime_ms ?? log.datetime * 1000;

/**
 * Folds every run of adjacent identical rows into its first row plus a repeat
 * count. `rows` is in table order (newest first), so the kept row is the
 * newest of its run and `repeat_since_ms` is the oldest.
 *
 * The gateway journals one row per request. An endpoint that is reloaded
 * often (closed-position history logs "Position history loaded") otherwise
 * fills the table with copies of one line and pushes the trade rows, and the
 * latency they carry, off screen. Rows with a latency or an order identity
 * are never folded.
 */
export function collapseRepeatedJournalRows(rows: readonly JournalLogEntry[]): JournalLogEntry[] {
  const collapsed: JournalLogEntry[] = [];
  for (const log of rows) {
    const head = collapsed[collapsed.length - 1];
    if (
      head !== undefined
      && isRepeatableJournalRow(head)
      && isRepeatableJournalRow(log)
      && isSameJournalLine(head, log)
    ) {
      collapsed[collapsed.length - 1] = {
        ...head,
        repeat_count: (head.repeat_count ?? 1) + (log.repeat_count ?? 1),
        repeat_since_ms: Math.min(
          head.repeat_since_ms ?? journalRowEpochMs(head),
          log.repeat_since_ms ?? journalRowEpochMs(log),
        ),
      };

      continue;
    }

    collapsed.push(log);
  }

  return collapsed;
}

/** Server records behind the visible rows; a collapsed row counts all of its run. */
export function countJournalRecords(rows: readonly JournalLogEntry[]): number {
  return rows.reduce((total, log) => total + (log.repeat_count ?? 1), 0);
}

// ---------------------------------------------------------------------------
// "Last trade latency" readout (§5.4)
// ---------------------------------------------------------------------------

export function selectLastTradeLatencyMs(
  samples: readonly OrderLatencySample[],
  scope: string,
): number | undefined {
  let best: { sequence: number; latency: number } | undefined;
  for (const sample of samples) {
    if (sample.sessionScope !== scope) continue;
    const isPlacement = sample.phase === 'placement_terminal';
    const isWsTerminal = sample.transport === 'websocket'
      && (sample.phase === 'order_filled' || sample.phase === 'order_rejected');
    const isRestTerminal = sample.transport === 'rest'
      && (sample.phase === 'rest_completed' || sample.phase === 'rest_failed');
    if (!isPlacement && !isWsTerminal && !isRestTerminal) continue;
    let latency: number | undefined = resolveOrderSampleLatencyMs(sample);
    if (latency === undefined && !isPlacement) {
      latency = isWsTerminal ? sample.terminalRttMs : sample.restRttMs;
    }

    if (typeof latency !== 'number' || !Number.isFinite(latency) || latency < 0) continue;
    if (!best || sample.sequence > best.sequence) best = { sequence: sample.sequence, latency };
  }

  return best?.latency;
}

/**
 * Resolves the "Last trade latency: <value>" readout for the Journal toolbar.
 * Priority:
 * 1. Local orderLatencyTelemetry sample for the active sessionScope.
 * 2. Newest server Trade/Gateway row with a valid latency_ms in the active sessionScope.
 * 3. Retained server trade latency from the same sessionScope across filter changes.
 */
export function resolveJournalTradeLatencyDisplay(
  samples: readonly OrderLatencySample[],
  serverLogs: readonly JournalLogEntry[],
  scope: string,
  retainedServerLatencyMs?: number,
): { latencyMs: number | undefined; text: string } {
  const localLatency = selectLastTradeLatencyMs(samples, scope);
  if (localLatency !== undefined) {
    return { latencyMs: localLatency, text: formatLatency(localLatency) };
  }

  for (const log of serverLogs) {
    const isTradeOrGateway = log.type === JOURNAL_TRADE_TYPE
      || log.type_text.trim().toLowerCase() === 'trade'
      || serverTerminalStatus(log) !== null;

    if (
      isTradeOrGateway
      && typeof log.latency_ms === 'number'
      && Number.isFinite(log.latency_ms)
      && log.latency_ms >= 0
    ) {
      return { latencyMs: log.latency_ms, text: formatLatency(log.latency_ms) };
    }
  }

  if (
    typeof retainedServerLatencyMs === 'number'
    && Number.isFinite(retainedServerLatencyMs)
    && retainedServerLatencyMs >= 0
  ) {
    return { latencyMs: retainedServerLatencyMs, text: formatLatency(retainedServerLatencyMs) };
  }

  return { latencyMs: undefined, text: '—' };
}
