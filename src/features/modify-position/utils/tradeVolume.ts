export interface TradeVolumeConstraints {
  step: number;
  min: number;
  max: number | null;
  modifyStepperMax: number | null;
  precision: number;
}

function positiveNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;
}

export function countDecimalPlaces(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const normalized = Math.abs(value).toString().toLowerCase();
  if (normalized.includes('e')) {
    const [mantissa = '', exponentText = '0'] = normalized.split('e');
    const exponent = Number(exponentText);
    const mantissaDecimals = mantissa.includes('.')
      ? (mantissa.split('.')[1]?.length ?? 0)
      : 0;
    const safeExponent = Number.isFinite(exponent) ? exponent : 0;
    return Math.max(0, mantissaDecimals - safeExponent);
  }
  if (!normalized.includes('.')) {
    return 0;
  }
  return normalized.split('.')[1]?.length ?? 0;
}

export function round8(value: number): number {
  return Number(value.toFixed(8));
}

export function resolveTradeVolumeConstraints(params: {
  positionVolume: number;
  isCloseMode: boolean;
  positionVolumeStep?: number | null;
  catalogVolumeStep?: number | null;
  catalogMinVolume?: number | null;
  catalogMaxVolume?: number | null;
}): TradeVolumeConstraints {
  const {
    positionVolume,
    isCloseMode,
    positionVolumeStep,
    catalogVolumeStep,
    catalogMinVolume,
    catalogMaxVolume,
  } = params;

  // A zero position step never shadows a valid catalog step, and a position
  // with finer precision keeps that precision when no step is known.
  const positionStep = positiveNumber(positionVolumeStep);
  const catalogStep = positiveNumber(catalogVolumeStep);
  let step = positionStep ?? catalogStep ?? 0.01;
  if (
    positionStep === null &&
    catalogStep === null &&
    positionVolume > 0 &&
    countDecimalPlaces(positionVolume) > countDecimalPlaces(step)
  ) {
    step = Math.pow(10, -countDecimalPlaces(positionVolume));
  }
  const min = positiveNumber(catalogMinVolume) ?? step;
  const catalogMax = positiveNumber(catalogMaxVolume);
  const max = isCloseMode ? positionVolume : catalogMax;
  const modifyStepperMax = !isCloseMode && catalogMax !== null
    ? round8(positionVolume + catalogMax)
    : max;
  const precision = Math.max(countDecimalPlaces(min), countDecimalPlaces(step));

  return {
    step,
    min,
    max,
    modifyStepperMax,
    precision,
  };
}

export function formatTradeVolume(value: number, precision: number): string {
  const safePrecision = Math.min(
    8,
    Math.max(0, Number.isFinite(precision) ? Math.floor(precision) : 0),
  );
  if (!Number.isFinite(value)) {
    return (0).toFixed(safePrecision);
  }
  return value.toFixed(safePrecision);
}

export function isVolumeMultipleOfStep(
  value: number,
  step: number,
  precision: number,
): boolean {
  if (!Number.isFinite(value) || !Number.isFinite(step) || !(step > 0)) {
    return false;
  }
  const tolerance = Math.pow(10, -(precision + 2));
  const nearest = Math.round(value / step) * step;
  return Math.abs(value - nearest) <= tolerance;
}

export function stepTradeVolume(
  current: number,
  direction: 1 | -1,
  constraints: TradeVolumeConstraints,
  isCloseMode: boolean,
): number {
  const precision = constraints.precision;
  const scale = Math.pow(10, precision);
  const stepInt = Math.round(constraints.step * scale);
  const minInt = Math.round(constraints.min * scale);
  const upperValue = isCloseMode ? constraints.max : constraints.modifyStepperMax;
  const upperInt = upperValue != null && Number.isFinite(upperValue)
    ? Math.round(upperValue * scale)
    : null;

  const baseValue = Number.isFinite(current) ? current : constraints.min;
  let nextInt = Math.round(baseValue * scale) + direction * stepInt;

  if (nextInt < minInt) {
    nextInt = minInt;
  }
  if (upperInt !== null && nextInt > upperInt) {
    nextInt = upperInt;
  }

  return Number((nextInt / scale).toFixed(Math.max(precision, 8)));
}

export function normalizeTradeVolumeInput(
  raw: string,
  fallbackVolume: number,
  constraints: TradeVolumeConstraints,
  isCloseMode: boolean,
): { value: number; formatted: string } {
  // Some keyboards type a comma as the decimal separator; treat it as a dot.
  const trimmed = raw.trim().replace(/,/g, '.');
  const parsed = trimmed === '' ? Number.NaN : Number(trimmed);

  if (!Number.isFinite(parsed) || !(parsed > 0)) {
    return {
      value: fallbackVolume,
      formatted: formatTradeVolume(fallbackVolume, constraints.precision),
    };
  }

  const precision = constraints.precision;
  const scale = Math.pow(10, precision);
  const stepInt = Math.round(constraints.step * scale) || 1;
  const minInt = Math.round(constraints.min * scale);
  const upperValue = isCloseMode ? constraints.max : constraints.modifyStepperMax;
  const upperInt = upperValue != null && Number.isFinite(upperValue)
    ? Math.round(upperValue * scale)
    : null;

  let snappedInt = Math.round(Math.round(parsed * scale) / stepInt) * stepInt;
  if (snappedInt < minInt) {
    snappedInt = minInt;
  }
  if (upperInt !== null && snappedInt > upperInt) {
    snappedInt = upperInt;
  }

  const value = Number((snappedInt / scale).toFixed(Math.max(precision, 8)));
  return {
    value,
    formatted: formatTradeVolume(value, precision),
  };
}

export function sanitizeVolumeDraft(raw: string): string | null {
  const normalized = raw.replace(/,/g, '.');
  return /^\d*\.?\d*$/.test(normalized) ? normalized : null;
}

export function validateModifyVolume(
  rawInput: string,
  positionVolume: number,
  constraints: TradeVolumeConstraints,
): string | null {
  const trimmedInput = rawInput.trim().replace(/,/g, '.');
  const parsed = trimmedInput === '' ? Number.NaN : Number(trimmedInput);

  if (!(parsed > 0)) {
    return 'Volume must be greater than zero';
  }
  if (Math.abs(parsed - positionVolume) <= 1e-8) {
    return null;
  }
  if (parsed < constraints.min) {
    return `Volume must be at least ${formatTradeVolume(constraints.min, constraints.precision)}`;
  }
  if (!isVolumeMultipleOfStep(parsed, constraints.step, constraints.precision)) {
    return `Volume must be a multiple of ${formatTradeVolume(constraints.step, constraints.precision)}`;
  }

  const absDelta = round8(Math.abs(parsed - positionVolume));
  if (absDelta < constraints.min) {
    return `Volume change must be at least ${formatTradeVolume(constraints.min, constraints.precision)}`;
  }
  if (
    parsed > positionVolume
    && constraints.max !== null
    && absDelta > constraints.max
  ) {
    return `Volume increase cannot exceed ${formatTradeVolume(constraints.max, constraints.precision)}`;
  }
  if (!isVolumeMultipleOfStep(absDelta, constraints.step, constraints.precision)) {
    return `Volume change must be a multiple of ${formatTradeVolume(constraints.step, constraints.precision)}`;
  }

  return null;
}

export function validateCloseVolume(
  rawInput: string,
  positionVolume: number,
  constraints: TradeVolumeConstraints,
): string | null {
  const trimmedInput = rawInput.trim().replace(/,/g, '.');
  const parsed = trimmedInput === '' ? Number.NaN : Number(trimmedInput);

  if (!(parsed > 0)) {
    return 'Close volume must be greater than zero';
  }
  if (parsed > positionVolume + 1e-8) {
    return `Close volume cannot exceed position volume (${formatTradeVolume(positionVolume, constraints.precision)})`;
  }
  if (Math.abs(parsed - positionVolume) <= 1e-8) {
    return null;
  }
  if (parsed < constraints.min) {
    return `Close volume must be at least ${formatTradeVolume(constraints.min, constraints.precision)}`;
  }
  if (!isVolumeMultipleOfStep(parsed, constraints.step, constraints.precision)) {
    return `Close volume must be a multiple of ${formatTradeVolume(constraints.step, constraints.precision)}`;
  }

  return null;
}

export function validateMarketOrderVolume(
  volume: number,
  constraints: TradeVolumeConstraints,
): string | null {
  if (!(volume > 0)) {
    return 'Volume must be greater than zero';
  }
  if (volume < constraints.min) {
    return `Volume must be at least ${formatTradeVolume(constraints.min, constraints.precision)}`;
  }
  if (constraints.max != null && volume > constraints.max) {
    return `Volume cannot exceed ${formatTradeVolume(constraints.max, constraints.precision)}`;
  }
  if (!isVolumeMultipleOfStep(volume, constraints.step, constraints.precision)) {
    return `Volume must be a multiple of ${formatTradeVolume(constraints.step, constraints.precision)}`;
  }
  return null;
}

export function computeVolumeDelta(
  parsedVolume: number,
  positionVolume: number,
  precision: number,
): {
  direction: 'increase' | 'decrease' | 'none';
  absDelta: number;
  badgeText: string | null;
} {
  const diff = round8(parsedVolume - positionVolume);
  if (Math.abs(diff) <= 1e-8) {
    return { direction: 'none', absDelta: 0, badgeText: null };
  }
  if (diff > 0) {
    return {
      direction: 'increase',
      absDelta: diff,
      badgeText: '+' + formatTradeVolume(diff, precision),
    };
  }
  return {
    direction: 'decrease',
    absDelta: Math.abs(diff),
    badgeText: '-' + formatTradeVolume(Math.abs(diff), precision),
  };
}

export function formatContractVolumeChip(
  actionVolume: number,
  contractSize: number | null | undefined,
  contractUnit?: string | null,
): string {
  if (
    !contractSize
    || !Number.isFinite(contractSize)
    || contractSize <= 0
    || !Number.isFinite(actionVolume)
    || actionVolume <= 0
  ) {
    return '—';
  }
  const total = round8(actionVolume * contractSize);
  const isWhole = Math.abs(total - Math.round(total)) < 1e-6;
  const formatted = isWhole ? String(Math.round(total)) : total.toFixed(2);
  const unit = contractUnit?.trim();
  return unit ? `${formatted} ${unit}` : formatted;
}
