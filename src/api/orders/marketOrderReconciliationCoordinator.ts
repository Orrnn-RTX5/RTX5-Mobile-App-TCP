// =================================================================================================
// FILE: marketOrderReconciliationCoordinator.ts
//
// WHAT THIS FILE DOES (in simple words)
// After a market order the app must read the real list of open positions from the server again.
// This second read is called "reconciliation". If the user sends many orders very fast (for example
// 50 taps), the app must not do 50 of these reads. This file groups them: every order is still sent
// at once, without waiting, but only ONE positions read is done after the last order of the group
// has finished.
//
// WORDS USED IN THIS FILE
//   - owner / ownerKey: the label of one account in one login session. Every owner has its own
//     group. A group is called a "batch".
//   - transport: the moment an order request is really sent over the network.
//   - evidence: the server answers of the orders in the batch (null when a result is unknown).
//   - barrier: a lock that stops other background refreshes from overwriting the positions list
//     while orders are being handled. Every order holds one barrier. To "release" a barrier means
//     to open it again.
//   - version: a counter that goes up by one every time an order is sent. It shows if a newer order
//     was sent while a positions read was running.
//
// HOW IT WORKS (short)
//   1. Before an order is sent, it joins the batch of its owner and gets a small "handle".
//   2. The order calls "markTransportStarted" on the handle when its request really goes out.
//   3. The order calls "finish" on the handle, with the server answer, when it is done.
//   4. When no order of the batch is running any more, the batch does one positions read with all
//      collected answers and then opens all barriers.
//
// USED BY: placeMarketOrder.ts.
// =================================================================================================

// The type of the server answer after a market order.
import type { PlaceOrderResponse } from './types';

// The small "handle" every order gets back. It has two functions.
export type MarketOrderReconciliationHandle = Readonly<{
  // Call this at the moment the order request is really sent.
  markTransportStarted: () => void;

  // Call this when the order is done. Pass the server answer, or null when the result is unknown
  // (error or timeout).
  finish: (evidence: PlaceOrderResponse | null) => void;
}>;

// What an order must give when it joins a batch.
export type MarketOrderReconciliationCoordinatorOptions = Readonly<{
  // The label of the account session. Orders with the same label share one batch.
  ownerKey: string;

  // Returns true while that account session is still the active one.
  isOwnerCurrent: () => boolean;

  // The function that does the positions read. It gets the collected answers and a check function
  // "isBatchCurrent" that tells if this read is still the newest one.
  reconcile: (
    evidence: readonly (PlaceOrderResponse | null)[],
    isBatchCurrent: () => boolean,
  ) => Promise<unknown>;

  // Opens the barrier that this order holds.
  releaseBarrier: () => void;

  // Optional: called when the positions read throws an error.
  onReconcileError?: (error: unknown) => void;
}>;

// The internal record kept for one owner (one batch).
type ReconciliationBatch = {
  // The label of the account session.
  ownerKey: string;

  // How many orders have joined and are not finished yet.
  activeOperations: number;

  // The counter of sent orders. It goes up by one every time an order request goes out.
  version: number;

  // true = a positions read is still needed.
  pendingReconciliation: boolean;

  // true = the read loop is running right now.
  running: boolean;

  // true = the batch was thrown away (test resets do this). It must do nothing more.
  cancelled: boolean;

  // The barrier-open functions of all orders that were really sent. They are kept until the final
  // read is done.
  startedBarrierReleases: Set<() => void>;

  // The answers of finished orders, stored under the version number each order got when it was
  // sent.
  evidenceByVersion: Map<number, PlaceOrderResponse | null>;

  // The newest "is this session still active?" check.
  isOwnerCurrent: () => boolean;

  // The newest positions read function.
  reconcile: (
    evidence: readonly (PlaceOrderResponse | null)[],
    isBatchCurrent: () => boolean,
  ) => Promise<unknown>;

  // The newest error callback.
  onReconcileError?: (error: unknown) => void;
};

// All batches that are alive right now. Map: ownerKey -> batch.
const batches = new Map<string, ReconciliationBatch>();

// Opens every barrier the batch holds. The list is emptied first, so each barrier is opened only
// once.
const releaseStartedBarriers = (batch: ReconciliationBatch) => {
  // Copy the list...
  const releases = [...batch.startedBarrierReleases];

  // ...empty the original...
  batch.startedBarrierReleases.clear();

  // ...and finally call every open function.
  releases.forEach((release) => release());
};

// Deletes a batch from the map when it has nothing left to do. All five conditions below must be
// true.
const removeIdleBatch = (batch: ReconciliationBatch) => {
  if (
    // No order is running,
    batch.activeOperations === 0 &&
    // no positions read is needed,
    !batch.pendingReconciliation &&
    // no positions read is running,
    !batch.running &&
    // no barrier is held,
    batch.startedBarrierReleases.size === 0 &&
    // and the map still points to this same batch (not to a newer one).
    batches.get(batch.ownerKey) === batch
  ) {
    batches.delete(batch.ownerKey);
  }
};

// -------------------------------------------------------------------------------------------------
// The read loop
// -------------------------------------------------------------------------------------------------
// Runs the positions read of a batch. It repeats the read when a newer order was sent in the
// meantime.
const drainReconciliationBatch = async (batch: ReconciliationBatch): Promise<void> => {
  // Do nothing when a loop is already running or the batch was thrown away.
  if (batch.running || batch.cancelled) return;

  // Mark the loop as running.
  batch.running = true;

  try {
    // Keep going while: the batch is alive, a read is needed, and no order is still running.
    while (
      // The batch has not been cancelled,
      !batch.cancelled &&
      // at least one sent order still needs a reconciliation read,
      batch.pendingReconciliation &&
      // and all overlapping order requests in this batch have settled.
      batch.activeOperations === 0
    ) {
      // The read is being done now, so clear the "needed" flag.
      batch.pendingReconciliation = false;

      // Remember the version at the start. If it changes later, a newer order was sent during the
      // read.
      const targetVersion = batch.version;

      // Take the read function to use.
      const reconcile = batch.reconcile;

      // Collect the answers of all orders up to this version, sorted from the oldest to the newest:
      const evidence = [...batch.evidenceByVersion.entries()]

        // Keep only outcomes from orders sent on or before `targetVersion`.
        .filter(([version]) => version <= targetVersion)

        // Sort outcomes in ascending dispatch version order.
        .sort(([left], [right]) => left - right)

        // Extract just the response object (or null) for each version.
        .map(([, response]) => response);

      // The check function given to the read. It is true only while: the batch is alive, no newer
      // order was sent, and the account session is still active.
      const isBatchCurrent = () => (
        // Batch was not reset,
        !batch.cancelled &&
        // no newer order started transport since `targetVersion`,
        batch.version === targetVersion &&
        // and the broker session owner is still active.
        batch.isOwnerCurrent()
      );

      try {
        // Do the positions read and wait for it.
        await reconcile(evidence, isBatchCurrent);
      } catch (error) {
        // A failed read must not crash anything. It is only reported.
        batch.onReconcileError?.(error);
      }

      // The batch was thrown away, or the user left this account session: drop everything, open all
      // barriers and stop.
      if (batch.cancelled || !batch.isOwnerCurrent()) {
        // Clear the pending reconciliation flag.
        batch.pendingReconciliation = false;

        // Discard all collected order outcomes for this stale batch.
        batch.evidenceByVersion.clear();

        // Release all held positions mutation barriers so polling is never stuck.
        releaseStartedBarriers(batch);

        // Exit the reconciliation loop immediately.
        break;
      }

      // No newer order was sent during the read, so this read was the final one: forget the answers
      // and open all barriers.
      if (batch.version === targetVersion) {
        // Clear the settled evidence map.
        batch.evidenceByVersion.clear();

        // Release all held barriers now that the final read has finished.
        releaseStartedBarriers(batch);
      } else {
        // A newer order was sent during the read, so the result may already be old. Keep the
        // barriers closed and ask for one more read.
        // A newer order POST started while the read was in flight. Its final
        // coalesced read owns the authoritative commit and all held barriers.
        batch.pendingReconciliation = true;
      }
    }
  } finally {
    // The loop has ended (normally or by an error).
    batch.running = false;

    // If a read became needed in the meantime and no order is running, start the loop again.
    if (
      // Batch is still active,
      !batch.cancelled &&
      // another reconciliation pass is pending,
      batch.pendingReconciliation &&
      // and no order operations are still in flight.
      batch.activeOperations === 0
    ) {
      // Restart the drain loop asynchronously.
      void drainReconciliationBatch(batch);
    } else {
      // Otherwise remove the batch when it has nothing left to do.
      removeIdleBatch(batch);
    }
  }
};

// -------------------------------------------------------------------------------------------------
// The entry point used by placeMarketOrder.ts
// -------------------------------------------------------------------------------------------------
// An order calls this BEFORE it is sent. The order joins the batch of its owner (a new batch is
// made when there is none) and gets back its handle.
/**
 * Groups overlapping market-order POSTs by immutable broker owner. Order
 * transport is never queued or capped; only the trailing authoritative
 * positions reconciliation is coalesced after the overlapping POSTs settle.
 */
export function beginCoalescedMarketOrderReconciliation(
  options: MarketOrderReconciliationCoordinatorOptions,
): MarketOrderReconciliationHandle {
  // Look for an existing batch of this owner.
  let batch = batches.get(options.ownerKey);

  // None yet, or the old one was thrown away: make a new, empty batch and store it.
  if (!batch || batch.cancelled) {
    batch = {
      // Bind this batch to the session owner key.
      ownerKey: options.ownerKey,

      // Start with zero active operations (incremented right below).
      activeOperations: 0,

      // Start the transport version counter at 0.
      version: 0,

      // No reconciliation is needed until a transport actually starts.
      pendingReconciliation: false,

      // The drain worker is not running yet.
      running: false,

      // Batch is active (not cancelled).
      cancelled: false,

      // Set of barrier release callbacks for started transports.
      startedBarrierReleases: new Set(),

      // Map of transport version -> order response (or null).
      evidenceByVersion: new Map(),

      // Session currency check function.
      isOwnerCurrent: options.isOwnerCurrent,

      // Positions reconciliation callback.
      reconcile: options.reconcile,

      // Optional reconciliation error handler.
      onReconcileError: options.onReconcileError,
    };

    // Save the new batch in the active batches map.
    batches.set(options.ownerKey, batch);
  } else {
    // A batch already exists: update its session currency check to the latest callback.
    batch.isOwnerCurrent = options.isOwnerCurrent;

    // Update its reconciliation function to the latest callback.
    batch.reconcile = options.reconcile;

    // Update its error handler to the latest callback.
    batch.onReconcileError = options.onReconcileError;
  }

  // One more order is now running in this batch.
  batch.activeOperations += 1;

  // Private state of THIS order. First: was the request really sent?
  let transportStarted = false;

  // The version number this order got when it was sent.
  let transportVersion: number | null = null;

  // Was "finish" already called?
  let finished = false;

  // The handle that is given back to the order.
  return {
    // Called when the order request really goes out.
    markTransportStarted: () => {
      // Ignore a second call, and ignore calls after "finish".
      if (finished || transportStarted) return;

      // Record that network transport has started for this order.
      transportStarted = true;

      // The batch was thrown away: only open this order's barrier and stop.
      if (batch.cancelled) {
        // Release the barrier immediately because the batch is already cancelled.
        options.releaseBarrier();

        // Stop without scheduling reconciliation.
        return;
      }

      // Give this order the next version number.
      batch.version += 1;

      // Save the assigned version number for this order.
      transportVersion = batch.version;

      // A sent order can change the positions, so a positions read is now needed.
      batch.pendingReconciliation = true;

      // Keep this order's barrier-open function until the final read is done.
      batch.startedBarrierReleases.add(options.releaseBarrier);
    },

    // Called when the order is done (success, rejection or error).
    finish: (evidence) => {
      // Only the first call counts.
      if (finished) return;

      // Mark this order handle as finished.
      finished = true;

      // One order less is running. The number never goes below zero.
      batch.activeOperations = Math.max(0, batch.activeOperations - 1);

      // The order was never sent (for example it failed a local check). Nothing changed on the
      // server, so open its barrier at once.
      if (!transportStarted) {
        options.releaseBarrier();
      } else if (transportVersion !== null && !batch.cancelled) {
        // The order was sent: store its answer under its version number, for the positions read.
        batch.evidenceByVersion.set(transportVersion, evidence);
      }

      // A batch that was thrown away does nothing more.
      if (batch.cancelled) return;

      // If a read is needed and this was the last running order, start the read loop. The loop runs
      // in the background; the order does not wait for it.
      if (batch.pendingReconciliation && batch.activeOperations === 0) {
        void drainReconciliationBatch(batch);
      } else {
        // Otherwise remove the batch when it has nothing left to do.
        removeIdleBatch(batch);
      }
    },
  };
}

// Clears everything: marks every batch as thrown away, opens all barriers and empties the map.
// Tests use it, and so does the reset of the accepted-symbol memory.
export function resetMarketOrderReconciliationCoordinatorForTests(): void {
  // Iterate through every active batch in the map.
  for (const batch of batches.values()) {
    // Mark the batch as cancelled so any running loop stops.
    batch.cancelled = true;

    // Clear the pending reconciliation flag.
    batch.pendingReconciliation = false;

    // Clear any stored order outcomes.
    batch.evidenceByVersion.clear();

    // Release all held positions mutation barriers.
    releaseStartedBarriers(batch);
  }

  // Empty the batches map completely.
  batches.clear();
}
