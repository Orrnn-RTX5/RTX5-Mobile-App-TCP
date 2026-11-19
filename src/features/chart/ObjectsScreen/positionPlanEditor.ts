// =============================================================================
// FILE: positionPlanEditor.ts
//
// What this file does:
// The logic behind the "position plan" editor on the Objects screen, for the Long position and
// Short position drawings. These drawings are risk/reward boxes: they show a planned trade with an
// entry price, a target price (where you take profit) and a stop price (where you cut the loss).
// No real trade is placed; it is only a plan drawn on the chart.
//
// Words used: long = a buy that profits when price goes up; short = a sell that profits when price
// goes down; risk = what you lose if the stop is hit; reward = what you gain at the target;
// risk/reward = reward divided by risk (shown as "1 : 2.5").
//
// The user can type the entry, target and stop prices, an account size and a risk percent. From
// those the editor shows the risk and reward amounts and the quantity to trade.
//
// Main pieces, in order:
// 1. Types and limits.
// 2. normalizePositionPlan and effectiveStopPrice: clean saved values; find the stop price.
// 3. getPositionPlanEditorValues: every number the editor shows.
// 4. applyPositionPlanPatch, resetPositionPlan: changes, each returning a new copy of the drawing.
// 5. Number readers and formatters for the text boxes.
//
// Used by ObjectsScreen. The chart drawing code computes the default stop the same way.
// =============================================================================

// Types of saved drawings and their position plan.
import type {
  ChartDrawingKind,
  PersistedChartDrawing,
  PersistedPositionPlan,
} from '../drawingPersistence';

/**
 * A change made in the editor. Null clears a value (for example back to the automatic stop).
 */
export type PositionPlanPatch = Partial<{
  entryPrice: number;
  targetPrice: number;
  stopPrice: number | null;
  accountSize: number | null;
  riskPercent: number | null;
}>;

/**
 * Long (buy) or short (sell) plan.
 */
export type PositionPlanDirection = 'long' | 'short';

/**
 * Everything the editor shows: direction, the three prices, whether the stop was set by the user,
 * account size, risk percent, the price distance to target and stop, the risk/reward ratio, the
 * money at risk and to gain, and the quantity. Values that cannot be worked out are null.
 */
export type PositionPlanEditorValues = {
  direction: PositionPlanDirection;
  entryPrice: number;
  targetPrice: number;
  stopPrice: number;
  stopIsCustom: boolean;
  accountSize: number | null;
  riskPercent: number;
  rewardPerUnit: number;
  riskPerUnit: number;
  riskReward: number | null;
  riskAmount: number | null;
  rewardAmount: number | null;
  quantity: number | null;
};

// Risk 1% of the account when the user has not set a percent.
export const DEFAULT_POSITION_RISK_PERCENT = 1;

// Upper limits for typed numbers and for the risk percent.
const PRICE_MAX = Number.MAX_SAFE_INTEGER;
const RISK_PERCENT_MAX = 100;

/**
 * True for the Long position and Short position drawings.
 */
export const drawingSupportsPositionPlanEditor = (kind: ChartDrawingKind) =>
  kind === 'prediction' || kind === 'shortPosition';

// The Short position drawing is short; the Long position drawing is long.
const positionPlanDirection = (kind: ChartDrawingKind): PositionPlanDirection =>
  kind === 'shortPosition' ? 'short' : 'long';

// Rounds a price to 5 decimals.
const roundPrice = (value: number) => Number(value.toFixed(5));

// Cleans the saved plan: each value must be a number above zero (else null). Account size and risk
// percent are kept under their limits.
function normalizePositionPlan(plan: PersistedPositionPlan | undefined): PersistedPositionPlan {
  return {
    stopPrice: typeof plan?.stopPrice === 'number' && Number.isFinite(plan.stopPrice) && plan.stopPrice > 0
      ? roundPrice(plan.stopPrice)
      : null,
    accountSize: typeof plan?.accountSize === 'number' && Number.isFinite(plan.accountSize) && plan.accountSize > 0
      ? Math.min(plan.accountSize, PRICE_MAX)
      : null,
    riskPercent: typeof plan?.riskPercent === 'number' && Number.isFinite(plan.riskPercent) && plan.riskPercent > 0
      ? Math.min(plan.riskPercent, RISK_PERCENT_MAX)
      : null,
  };
}

/**
 * Effective stop price: the persisted stop when set, otherwise the 1:1 mirror
 * of the target distance on the opposite side of the entry. Must stay in sync
 * with resolvePositionPlanStop in longPositionRuntime.ts.
 */
function effectiveStopPrice(
  entryPrice: number,
  targetPrice: number,
  stopPrice: number | null,
  direction: PositionPlanDirection,
) {
  // The user set a stop: use it.
  if (stopPrice !== null) {
    return stopPrice;
  }

  // No stop set: put it the same distance from the entry as the target, on the other side.
  return direction === 'short'
    ? roundPrice(entryPrice + (entryPrice - targetPrice))
    : roundPrice(entryPrice - (targetPrice - entryPrice));
}

/**
 * Works out every number the editor shows. Null when the drawing is not a position drawing or has
 * no entry and target point yet.
 */
export function getPositionPlanEditorValues(
  drawing: PersistedChartDrawing | null | undefined,
): PositionPlanEditorValues | null {
  if (!drawing || !drawingSupportsPositionPlanEditor(drawing.kind)) {
    return null;
  }

  // The first point of the drawing is the entry, the second is the target.
  const entryPoint = drawing.points[0];
  const targetPoint = drawing.points[1];
  if (!entryPoint || !targetPoint) {
    return null;
  }

  // Read direction, saved plan, prices, the stop and the risk percent.
  const direction = positionPlanDirection(drawing.kind);
  const plan = normalizePositionPlan(drawing.position);
  const entryPrice = roundPrice(entryPoint.price);
  const targetPrice = roundPrice(targetPoint.price);
  const stopPrice = effectiveStopPrice(entryPrice, targetPrice, plan.stopPrice, direction);
  const riskPercent = plan.riskPercent ?? DEFAULT_POSITION_RISK_PERCENT;

  // Price distance to the target (gain) and to the stop (loss), in the trade's direction. The
  // ratio needs a loss distance above zero.
  const rewardPerUnit = direction === 'short' ? entryPrice - targetPrice : targetPrice - entryPrice;
  const riskPerUnit = direction === 'short' ? stopPrice - entryPrice : entryPrice - stopPrice;
  const riskReward = riskPerUnit > 0 ? rewardPerUnit / riskPerUnit : null;

  // With an account size: money at risk = account times risk percent; money to gain = risk times
  // the ratio; quantity = money at risk divided by the loss per unit.
  const riskAmount = plan.accountSize !== null ? (plan.accountSize * riskPercent) / 100 : null;
  const rewardAmount = riskAmount !== null && riskReward !== null ? riskAmount * riskReward : null;
  const quantity = riskAmount !== null && riskPerUnit > 0 ? riskAmount / riskPerUnit : null;

  // All values for the editor. The stop counts as "custom" only when the user set it.
  return {
    direction,
    entryPrice,
    targetPrice,
    stopPrice,
    stopIsCustom: plan.stopPrice !== null,
    accountSize: plan.accountSize,
    riskPercent,
    rewardPerUnit,
    riskPerUnit,
    riskReward,
    riskAmount,
    rewardAmount,
    quantity,
  };
}

/**
 * Applies the user's changes and returns a new copy of the drawing. Entry and target prices move
 * the drawing's first and second points; stop, account size and risk percent go into the plan.
 */
export function applyPositionPlanPatch(
  drawing: PersistedChartDrawing,
  patch: PositionPlanPatch,
  now = Date.now(),
): PersistedChartDrawing {
  // Not a position drawing: leave it unchanged.
  if (!drawingSupportsPositionPlanEditor(drawing.kind)) {
    return drawing;
  }

  const plan = normalizePositionPlan(drawing.position);

  // For each plan value: the new value when changed (null clears it), else the saved value.
  const nextPlan: PersistedPositionPlan = {
    stopPrice: patch.stopPrice !== undefined
      ? (patch.stopPrice === null ? null : roundPrice(patch.stopPrice))
      : plan.stopPrice,
    accountSize: patch.accountSize !== undefined
      ? (patch.accountSize === null ? null : Math.min(patch.accountSize, PRICE_MAX))
      : plan.accountSize,
    riskPercent: patch.riskPercent !== undefined
      ? (patch.riskPercent === null ? null : Math.min(patch.riskPercent, RISK_PERCENT_MAX))
      : plan.riskPercent,
  };

  // Move the entry point and/or the target point to the new prices.
  const nextPoints = drawing.points.map((point, index) => {
    if (index === 0 && patch.entryPrice !== undefined) {
      return { ...point, price: roundPrice(patch.entryPrice) };
    }

    if (index === 1 && patch.targetPrice !== undefined) {
      return { ...point, price: roundPrice(patch.targetPrice) };
    }

    return point;
  });

  // When all plan values are cleared, the plan is removed from the drawing.
  const planIsEmpty = nextPlan.stopPrice === null && nextPlan.accountSize === null && nextPlan.riskPercent === null;

  return {
    ...drawing,
    points: nextPoints,
    position: planIsEmpty ? undefined : nextPlan,
    updatedAt: now,
  };
}

/**
 * Removes the saved plan (stop, account size, risk percent) so the defaults apply again.
 */
export function resetPositionPlan(drawing: PersistedChartDrawing, now = Date.now()) {
  if (!drawingSupportsPositionPlanEditor(drawing.kind)) {
    return drawing;
  }

  return {
    ...drawing,
    position: undefined,
    updatedAt: now,
  };
}

/**
 * Reads a number typed by the user. Null when it is not a number above zero; capped at the
 * maximum.
 */
export function parsePositionPlanNumber(value: string, max = PRICE_MAX): number | null {
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, max) : null;
}

/**
 * Reads a typed risk percent (at most 100).
 */
export function parsePositionPlanRiskPercent(value: string) {
  return parsePositionPlanNumber(value, RISK_PERCENT_MAX);
}

/**
 * A number as text for a text box, without extra zeros. Empty text for no value.
 */
export function formatPositionPlanNumber(value: number | null, maxDecimals = 5) {
  if (value === null || !Number.isFinite(value)) {
    return '';
  }

  return Number(value.toFixed(maxDecimals)).toString();
}

/**
 * The risk/reward ratio as "1 : 2.5", or a dash when there is none.
 */
export function formatPositionPlanRiskReward(value: number | null) {
  return value === null || !Number.isFinite(value) || value <= 0
    ? '—'
    : `1 : ${Number(value.toFixed(2))}`;
}
