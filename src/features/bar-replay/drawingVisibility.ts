/**
 * Drawing visibility & ephemeral replay-drawing isolation for Bar Replay.
 *
 * Rules:
 * 1. Pre-existing live drawings are hidden if ANY anchor has `time > cursorSec`,
 *    EXCEPT Long/Short Position boxes (`long_position`, `short_position`, etc.)
 *    whose primary entry anchor `time <= cursorSec` (their projected target/stop
 *    box right-edge time is allowed to extend past `cursorSec`).
 * 2. Drawings created during replay are tracked as **ephemeral**:
 *    - Never persisted to backend or AsyncStorage.
 *    - Automatically hidden when stepping back before their creation bar
 *      (`cursorSec < createdAtCursorSec`).
 *    - Completely deleted on replay exit while preserving all live drawings.
 */

export interface ReplayDrawingPointLike {
  time?: number | string | null;
  timestamp?: number | string | null;
  t?: number | string | null;
  price?: number | null;
}

export interface ReplayDrawingRecordLike {
  id: string;
  type?: string;
  tool?: string;
  kind?: string;
  points?: readonly ReplayDrawingPointLike[];
  anchors?: readonly ReplayDrawingPointLike[];
  p1?: ReplayDrawingPointLike | null;
  p2?: ReplayDrawingPointLike | null;
  p3?: ReplayDrawingPointLike | null;
  time?: number | string | null;
  startTime?: number | string | null;
  endTime?: number | string | null;
  [key: string]: unknown;
}

export interface EphemeralReplayDrawingEntry<T extends ReplayDrawingRecordLike = ReplayDrawingRecordLike> {
  record: T;
  createdAtCursorSec: number;
}

const POSITION_BOX_TYPES = new Set<string>([
  'long_position',
  'short_position',
  'longposition',
  'shortposition',
  'long-position',
  'short-position',
  'risk_reward_long',
  'risk_reward_short',
  'position_long',
  'position_short',
]);

function normalizeDrawingTimeSec(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return raw >= 1e12 ? Math.floor(raw / 1_000) : Math.floor(raw);
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 0) {
      return normalizeDrawingTimeSec(asNum);
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed / 1_000);
    }
  }
  return null;
}

function readPointTimeSec(point: ReplayDrawingPointLike | null | undefined): number | null {
  if (!point || typeof point !== 'object') return null;
  return normalizeDrawingTimeSec(point.time ?? point.timestamp ?? point.t);
}

export function isPositionBoxDrawing(drawing: ReplayDrawingRecordLike): boolean {
  const rawType = String(drawing.type ?? drawing.tool ?? drawing.kind ?? '')
    .trim()
    .toLowerCase();
  return POSITION_BOX_TYPES.has(rawType);
}

/**
 * Extracts all anchor timestamps (in Unix seconds) from a drawing record.
 * The first entry corresponds to the primary/entry anchor when present.
 */
export function extractDrawingAnchorTimesSec(drawing: ReplayDrawingRecordLike): number[] {
  const times: number[] = [];

  const pushIfValid = (raw: unknown) => {
    const sec = normalizeDrawingTimeSec(raw);
    if (sec !== null) times.push(sec);
  };

  if (Array.isArray(drawing.points)) {
    for (let i = 0; i < drawing.points.length; i += 1) {
      const t = readPointTimeSec(drawing.points[i]);
      if (t !== null) times.push(t);
    }
  }

  if (Array.isArray(drawing.anchors)) {
    for (let i = 0; i < drawing.anchors.length; i += 1) {
      const t = readPointTimeSec(drawing.anchors[i]);
      if (t !== null) times.push(t);
    }
  }

  if (times.length === 0) {
    const p1 = readPointTimeSec(drawing.p1);
    const p2 = readPointTimeSec(drawing.p2);
    const p3 = readPointTimeSec(drawing.p3);
    if (p1 !== null) times.push(p1);
    if (p2 !== null) times.push(p2);
    if (p3 !== null) times.push(p3);
  }

  if (times.length === 0) {
    pushIfValid(drawing.startTime);
    pushIfValid(drawing.time);
    pushIfValid(drawing.endTime);
  }

  return times;
}

/**
 * Determines whether a pre-existing live drawing should be visible at `cursorSec`.
 */
export function isLiveDrawingVisibleAtCursor(
  drawing: ReplayDrawingRecordLike,
  cursorSec: number,
): boolean {
  if (!Number.isFinite(cursorSec)) return true;
  const safeCursor = Math.floor(cursorSec);
  const anchorTimes = extractDrawingAnchorTimesSec(drawing);

  // Drawings with no time anchors (e.g. pure horizontal price lines) remain visible.
  if (anchorTimes.length === 0) {
    return true;
  }

  // Exception: Long/Short Position boxes anchored <= cursorSec remain visible
  // even when their right-hand projection edge extends past cursorSec.
  if (isPositionBoxDrawing(drawing)) {
    const primaryEntryTime = anchorTimes[0];
    return primaryEntryTime <= safeCursor;
  }

  // Standard rule: hide if ANY anchor lies strictly in the future (`time > cursorSec`).
  for (let i = 0; i < anchorTimes.length; i += 1) {
    if (anchorTimes[i] > safeCursor) {
      return false;
    }
  }

  return true;
}

/**
 * Pure manager tracking pre-existing live drawings (immutable during replay) and
 * ephemeral drawings created while replay is active.
 */
export class ReplayDrawingIsolationManager<
  T extends ReplayDrawingRecordLike = ReplayDrawingRecordLike,
> {
  private liveSnapshot: T[];
  private readonly liveIds: Set<string>;
  private ephemeralMap = new Map<string, EphemeralReplayDrawingEntry<T>>();

  constructor(liveDrawings: readonly T[] = []) {
    this.liveSnapshot = liveDrawings.map((d) => ({ ...d }));
    this.liveIds = new Set(this.liveSnapshot.map((d) => String(d.id)));
  }

  getLiveDrawingsSnapshot(): T[] {
    return this.liveSnapshot.map((d) => ({ ...d }));
  }

  getEphemeralDrawings(): EphemeralReplayDrawingEntry<T>[] {
    return Array.from(this.ephemeralMap.values()).map((entry) => ({
      record: { ...entry.record },
      createdAtCursorSec: entry.createdAtCursorSec,
    }));
  }

  isEphemeralDrawing(id: string): boolean {
    return this.ephemeralMap.has(String(id));
  }

  /**
   * Computes the exact list of drawings that should be rendered at `cursorSec`:
   * - Pre-existing live drawings passing `isLiveDrawingVisibleAtCursor`
   * - Ephemeral replay-created drawings whose `createdAtCursorSec <= cursorSec`
   *   AND whose own anchors pass `isLiveDrawingVisibleAtCursor`.
   */
  getVisibleDrawingsAtCursor(cursorSec: number): T[] {
    const safeCursor = Math.floor(cursorSec);
    const visible: T[] = [];

    for (let i = 0; i < this.liveSnapshot.length; i += 1) {
      const d = this.liveSnapshot[i];
      if (isLiveDrawingVisibleAtCursor(d, safeCursor)) {
        visible.push({ ...d });
      }
    }

    for (const entry of this.ephemeralMap.values()) {
      if (
        entry.createdAtCursorSec <= safeCursor &&
        isLiveDrawingVisibleAtCursor(entry.record, safeCursor)
      ) {
        visible.push({ ...entry.record });
      }
    }

    return visible;
  }

  /**
   * Reconciles a `DRAWINGS_CHANGED` payload emitted from the chart during replay.
   * Any newly created drawing is captured strictly as ephemeral (never modifying `liveSnapshot`).
   * Deletions of ephemeral drawings remove them from `ephemeralMap`; live drawings are NEVER
   * permanently deleted from `liveSnapshot` during replay.
   */
  syncFromReplayChartDrawings(nextChartDrawings: readonly T[], cursorSec: number): void {
    const safeCursor = Math.floor(cursorSec);
    const seenEphemeralIds = new Set<string>();

    for (let i = 0; i < nextChartDrawings.length; i += 1) {
      const item = nextChartDrawings[i];
      if (!item || !item.id) continue;
      const id = String(item.id);
      if (this.liveIds.has(id)) {
        // Ignore mutations to live drawings during replay so live storage stays pristine.
        continue;
      }
      seenEphemeralIds.add(id);
      const existing = this.ephemeralMap.get(id);
      if (existing) {
        existing.record = { ...item };
      } else {
        this.ephemeralMap.set(id, {
          record: { ...item },
          createdAtCursorSec: safeCursor,
        });
      }
    }

    // Remove ephemeral drawings that were visible at `safeCursor` and explicitly deleted by the user.
    for (const [id, entry] of Array.from(this.ephemeralMap.entries())) {
      if (entry.createdAtCursorSec <= safeCursor && !seenEphemeralIds.has(id)) {
        this.ephemeralMap.delete(id);
      }
    }
  }

  addEphemeralDrawing(drawing: T, cursorSec: number): void {
    const id = String(drawing.id);
    if (this.liveIds.has(id)) return;
    this.ephemeralMap.set(id, {
      record: { ...drawing },
      createdAtCursorSec: Math.floor(cursorSec),
    });
  }

  removeEphemeralDrawing(id: string): boolean {
    return this.ephemeralMap.delete(String(id));
  }

  /**
   * Clears ALL replay-created ephemeral drawings and returns the untouched live drawings
   * to restore onto the chart on replay exit.
   */
  exitAndRestoreLiveDrawings(): T[] {
    this.ephemeralMap.clear();
    return this.getLiveDrawingsSnapshot();
  }
}
