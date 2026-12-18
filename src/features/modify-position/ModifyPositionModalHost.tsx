// Retained hosts for the Modify Position modal.
// One host is driven by explicit props for a single ticket; the other is
// driven by the shared controller so any screen can open the sheet without
// a navigation first paint. Both auto-dismiss when the open ticket has
// disappeared from its live store for an external reason.

import { memo, useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import { usePositionsState } from '../../state/positionsState';
import { usePendingOrdersState } from '../../state/pendingOrdersState';
import { ModifyPositionModal } from './ModifyPositionModal';
import {
  closeModifyPositionModal,
  modifyPositionModalController,
  type ModifyPositionModalHostSnapshot,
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

interface ActiveHostedModifyPositionModalProps {
  initialMode: 'modify' | 'close';
  positionId: string;
  protectionLevel?: 'sl' | 'tp' | null;
  onClose: () => void;
}

const ActiveHostedModifyPositionModal = memo(function ActiveHostedModifyPositionModal(
  props: ActiveHostedModifyPositionModalProps,
) {
  const { initialMode, positionId, protectionLevel, onClose } = props;
  const positions = usePositionsState((state) => state.positions);
  const positionSnapshots = usePositionsState((state) => state.positionSnapshots);
  const seenInPositionsRef = useRef(false);

  const liveItem = positions.find((item) => String(item.id) === String(positionId));
  const snapshotItem = positionSnapshots[String(positionId)] ?? positionSnapshots[positionId];
  const targetItem = liveItem ?? snapshotItem;
  const target: ModifyPositionTarget | null = targetItem
    ? positionItemToModifyTarget(targetItem)
    : null;

  // Once the ticket was live in the list, its disappearance closes the sheet.
  useEffect(() => {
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

  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  if (!target) {
    return null;
  }

  return (
    <ModifyPositionModal
      isOpen
      kind="position"
      initialMode={initialMode}
      position={target}
      initialFocusProtection={protectionLevel}
      onClose={handleClose}
    />
  );
});

// Hosts the modal for one position looked up by ticket id. A primed
// snapshot covers the first frame before the positions list arrives.
export const HostedModifyPositionModal = memo(function HostedModifyPositionModal(
  props: HostedModifyPositionModalProps,
) {
  if (!props.positionId) {
    return null;
  }

  return (
    <ActiveHostedModifyPositionModal
      initialMode={props.initialMode}
      positionId={props.positionId}
      protectionLevel={props.protectionLevel}
      onClose={props.onClose}
    />
  );
});

interface ActiveModifyPositionModalHostProps {
  snapshot: ModifyPositionModalHostSnapshot;
  target: ModifyPositionTarget;
}

// Active inner host mounted only while the modal is open, keeping live store
// subscriptions and the native Modal completely unmounted while closed.
const ActiveModifyPositionModalHost = memo(function ActiveModifyPositionModalHost({
  snapshot,
  target,
}: ActiveModifyPositionModalHostProps) {
  const positions = usePositionsState((state) => state.positions);
  const pendingOrders = usePendingOrdersState((state) => state.orders);
  const seenLiveTicketKeyRef = useRef<string | null>(null);

  const expectedKey = ticketKey(snapshot.kind, target.id);

  // Resolve the controller target against its live store, falling back to
  // the open-request target on the very first frame.
  let storeTarget: ModifyPositionTarget | null = null;
  if (snapshot.kind === 'position') {
    const item = positions.find((position) => String(position.id) === String(target.id));
    storeTarget = item ? positionItemToModifyTarget(item) : null;
  } else {
    const order = pendingOrders.find((pending) => pending.ticket === target.id);
    storeTarget = order ? pendingOrderToModifyTarget(order) : null;
  }
  const liveTarget: ModifyPositionTarget = storeTarget ?? target;

  // A ticket that was live in its store and then vanishes externally
  // dismisses the sheet right away, scoped to the current revision.
  useEffect(() => {
    if (storeTarget) {
      seenLiveTicketKeyRef.current = ticketKey(snapshot.kind, storeTarget.id);
      return;
    }
    if (
      seenLiveTicketKeyRef.current &&
      seenLiveTicketKeyRef.current === expectedKey
    ) {
      seenLiveTicketKeyRef.current = null;
      closeModifyPositionModal(snapshot.revision);
    }
  }, [storeTarget, expectedKey, snapshot.kind, snapshot.revision]);

  const handleClose = useCallback(() => {
    closeModifyPositionModal(snapshot.revision);
  }, [snapshot.revision]);

  return (
    <ModifyPositionModal
      isOpen
      kind={snapshot.kind}
      initialMode={snapshot.initialMode}
      position={liveTarget}
      sessionScope={snapshot.sessionScope ?? undefined}
      initialFocusProtection={snapshot.initialFocusProtection}
      onClose={handleClose}
    />
  );
});

// Lightweight root controller listener. Subscribes only to modal-open state
// while closed and mounts the live-store host + Modal solely when open.
export const ModifyPositionModalHost = memo(function ModifyPositionModalHost() {
  const snapshot = useSyncExternalStore(
    modifyPositionModalController.subscribe,
    modifyPositionModalController.getSnapshot,
    modifyPositionModalController.getSnapshot,
  );

  if (!snapshot.visible || !snapshot.target) {
    return null;
  }

  return (
    <ActiveModifyPositionModalHost
      snapshot={snapshot}
      target={snapshot.target}
    />
  );
});
