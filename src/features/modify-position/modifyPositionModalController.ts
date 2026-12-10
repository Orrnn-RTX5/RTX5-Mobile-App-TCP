// Pure pub/sub controller for the retained Modify Position modal host.
// Any screen can open the modal for a position or pending order and flip it
// visible in the same JS turn, without a router navigation first paint.
// This file imports types only, so it stays safe to load in plain Node tests.

import type {
  ModifyPositionDialogMode,
  ModifyPositionModalKind,
  ModifyPositionTarget,
} from './types';

// Request used to open the modal for one position or pending order.
export interface OpenModifyPositionModalRequest {
  kind: ModifyPositionModalKind;
  initialMode?: ModifyPositionDialogMode;
  target: ModifyPositionTarget;
  sessionScope?: string;
  initialFocusProtection?: 'sl' | 'tp' | null;
}

// Immutable snapshot exposed to the modal host component via subscription.
export interface ModifyPositionModalHostSnapshot {
  revision: number;
  visible: boolean;
  kind: ModifyPositionModalKind;
  initialMode: ModifyPositionDialogMode;
  target: ModifyPositionTarget | null;
  sessionScope: string | null;
  initialFocusProtection: 'sl' | 'tp' | null;
}

// Public controller API used to show, hide, and observe the retained modal.
export type ModifyPositionModalController = Readonly<{
  getSnapshot: () => ModifyPositionModalHostSnapshot;
  open: (request: OpenModifyPositionModalRequest) => number;
  close: (revision?: number) => boolean;
  isVisible: () => boolean;
  subscribe: (listener: () => void) => () => void;
}>;

// Initial hidden snapshot before the modal was ever opened.
const CLOSED: ModifyPositionModalHostSnapshot = Object.freeze({
  revision: 0,
  visible: false,
  kind: 'position',
  initialMode: 'modify',
  target: null,
  sessionScope: null,
  initialFocusProtection: null,
});

// Bump when the controller interface changes so hot-reloaded globals refresh.
const MODIFY_POSITION_MODAL_CONTROLLER_VERSION = 1;

// Factory creating an isolated modal controller instance (also for tests).
export function createModifyPositionModalController(): ModifyPositionModalController {
  const listeners = new Set<() => void>();
  let snapshot: ModifyPositionModalHostSnapshot = CLOSED;

  // Replaces the current snapshot and notifies all subscribed UI listeners.
  const publish = (next: ModifyPositionModalHostSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  return Object.freeze({
    getSnapshot: () => snapshot,

    // Opens the modal for the requested target and returns the new revision.
    open: (request) => {
      const revision = snapshot.revision + 1;
      publish(
        Object.freeze({
          revision,
          visible: true,
          kind: request.kind,
          initialMode: request.initialMode ?? 'modify',
          target: request.target,
          sessionScope: request.sessionScope ?? null,
          initialFocusProtection: request.initialFocusProtection ?? null,
        }),
      );
      return revision;
    },

    // Hides the modal, optionally only when the revision still matches.
    close: (revision) => {
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }
      if (!snapshot.visible) {
        return false;
      }
      publish(
        Object.freeze({
          ...snapshot,
          revision: snapshot.revision + 1,
          visible: false,
        }),
      );
      return true;
    },

    isVisible: () => snapshot.visible,

    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

// Global singleton container preserving one controller across Fast Refresh.
type ModifyPositionModalControllerGlobal = typeof globalThis & {
  __rtx5ModifyPositionModalController?: ModifyPositionModalController;
  __rtx5ModifyPositionModalControllerVersion?: number;
};

const controllerGlobal = globalThis as ModifyPositionModalControllerGlobal;
const existing = controllerGlobal.__rtx5ModifyPositionModalController;

export const modifyPositionModalController =
  existing &&
  controllerGlobal.__rtx5ModifyPositionModalControllerVersion ===
    MODIFY_POSITION_MODAL_CONTROLLER_VERSION &&
  typeof existing.open === 'function' &&
  typeof existing.close === 'function'
    ? existing
    : createModifyPositionModalController();

controllerGlobal.__rtx5ModifyPositionModalController = modifyPositionModalController;
controllerGlobal.__rtx5ModifyPositionModalControllerVersion =
  MODIFY_POSITION_MODAL_CONTROLLER_VERSION;

// Convenience helper to open the modal on the shared controller.
export function openModifyPositionModal(request: OpenModifyPositionModalRequest) {
  return modifyPositionModalController.open(request);
}

// Convenience helper to dismiss the modal on the shared controller.
export function closeModifyPositionModal(revision?: number) {
  return modifyPositionModalController.close(revision);
}

// Convenience helper to check whether the modal is currently open.
export function isModifyPositionModalVisible() {
  return modifyPositionModalController.isVisible();
}
