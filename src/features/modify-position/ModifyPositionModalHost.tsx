// Retained hosts for the Modify Position modal.
// One host is driven by explicit props for a single ticket; the other is
// driven by the shared controller so any screen can open the sheet without
// a navigation first paint. Both auto-dismiss when the open ticket has
// disappeared from its live store for an external reason.

import { memo, useEffect, useRef, useSyncExternalStore } from 'react';

import { usePositionsState } from '../../state/positionsState';
import { usePendingOrdersState } from '../../state/pendingOrdersState';
import { ModifyPositionModal } from './ModifyPositionModal';
import {
  closeModifyPositionModal,
  modifyPositionModalController,
} from './modifyPositionModalController';
import {
  pendingOrderToModifyTarget,
  positionItemToModifyTarget,
} from './utils/modifyPositionRuntimeDeps';
import type { ModifyPositionTarget } from './types';

// Builds the live-store ticket key used to notice external removals.
function ticketKey(kind: 'position' | 'pending-order', id: number): string {
  return `${kind}:${id}`;
}

// Props for a single-ticket hosted modal.
export interface HostedModifyPositionModalProps {
  initialMode: 'modify' | 'close';
  positionId: string | null;
  protectionLevel?: 'sl' | 'tp' | null;
  onClose: () => void;
}

// Hosts the modal for one position looked up by ticket id. A primed
// snapshot covers the first frame before the positions list arrives.
export const HostedModifyPositionModal = memo(function HostedModifyPositionModal(
  props: HostedModifyPositionModalProps,
) {
  const { initialMode, positionId, protectionLevel, onClose } = props;
  const positions = usePositionsState((state) => state.positions);
  const positionSnapshots = usePositionsState((state) => state.positionSnapshots);
  const seenInPositionsRef = useRef(false);

  const liveItem = positionId
    ? positions.find((item) => String(item.id) === String(positionId))
    : undefined;
  const snapshotItem = positionId
    ? (positionSnapshots[String(positionId)] ??
      positionSnapshots[positionId])
    : undefined;
  const targetItem = liveItem ?? snapshotItem;
  const target: ModifyPositionTarget | null = targetItem
    ? positionItemToModifyTarget(targetItem)
    : null;

  // Once the ticket was live in the list, its disappearance closes the sheet.
  useEffect(() => {
    if (!positionId) {
      seenInPositionsRef.current = false;
      return;
    }
    const inPositions = positions.some((item) => String(item.id) === String(positionId));
    if (inPositions) {
      seenInPositionsRef.current = true;
      return;
    }
    if (seenInPositionsRef.current) {
      seenInPositionsRef.current = false;
      onClose();
    }
  }, [positions, positionId, onClose]);

  return (
    <ModifyPositionModal
      isOpen={Boolean(target)}
      kind="position"
      initialMode={initialMode}
      position={target}
      initialFocusProtection={protectionLevel}
      onClose={() => onClose()}
    />
  );
});

// Shared controller host. Renders through the retained sheet whenever the
// controller snapshot is visible and resolves to a live store ticket.
export const ModifyPositionModalHost = memo(function ModifyPositionModalHost() {
  const snapshot = useSyncExternalStore(
    modifyPositionModalController.subscribe,
    modifyPositionModalController.getSnapshot,
    modifyPositionModalController.getSnapshot,
  );
  const positions = usePositionsState((state) => state.positions);
  const pendingOrders = usePendingOrdersState((state) => state.orders);
  const seenLiveTicketKeyRef = useRef<string | null>(null);

  const visible = snapshot.visible && Boolean(snapshot.target);
  const expectedKey =
    visible && snapshot.target ? ticketKey(snapshot.kind, snapshot.target.id) : null;

  // Resolve the controller target against its live store, falling back to
  // the open-request target on the very first frame.
  let storeTarget: ModifyPositionTarget | null = null;
  if (visible && snapshot.target) {
    if (snapshot.kind === 'position') {
      const item = positions.find(
        (position) => String(position.id) === String(snapshot.target?.id),
      );
      storeTarget = item ? positionItemToModifyTarget(item) : null;
    } else {
      const order = pendingOrders.find(
        (pending) => pending.ticket === snapshot.target?.id,
      );
      storeTarget = order ? pendingOrderToModifyTarget(order) : null;
    }
  }
  const liveTarget: ModifyPositionTarget | null = storeTarget ?? snapshot.target;

  // A ticket that was live in its store and then vanishes externally
  // dismisses the sheet right away, scoped to the current revision.
  useEffect(() => {
    if (!visible) {
      seenLiveTicketKeyRef.current = null;
      return;
    }
    if (storeTarget) {
      seenLiveTicketKeyRef.current = ticketKey(snapshot.kind, storeTarget.id);
      return;
    }
    if (
      seenLiveTicketKeyRef.current &&
      expectedKey &&
      seenLiveTicketKeyRef.current === expectedKey
    ) {
      seenLiveTicketKeyRef.current = null;
      closeModifyPositionModal(snapshot.revision);
    }
  }, [visible, storeTarget, expectedKey, snapshot.kind, snapshot.revision]);

  return (
    <ModifyPositionModal
      isOpen={snapshot.visible && Boolean(liveTarget)}
      kind={snapshot.kind}
      initialMode={snapshot.initialMode}
      position={liveTarget}
      sessionScope={snapshot.sessionScope ?? undefined}
      initialFocusProtection={snapshot.initialFocusProtection}
      onClose={() => closeModifyPositionModal(snapshot.revision)}
    />
  );
});
