/**
 * Retained host controller for the Quotes '+' Add Symbol screen.
 *
 * Reveals a pre-mounted full-screen layer synchronously in the touch-down turn
 * without allocating a native Android Modal window or re-rendering the live
 * Quotes FlatList.
 */

export type QuotesAddSymbolHostSnapshot = Readonly<{
  revision: number;
  visible: boolean;
}>;

export type QuotesAddSymbolHostVisualApplier = (visible: boolean) => void;
export type QuotesAddSymbolHostCloseListener = () => void;

export type QuotesAddSymbolHostController = Readonly<{
  getSnapshot: () => QuotesAddSymbolHostSnapshot;
  hide: (revision?: number) => boolean;
  isVisible: () => boolean;
  onClosed: (listener: QuotesAddSymbolHostCloseListener) => () => void;
  registerVisualApplier: (applier: QuotesAddSymbolHostVisualApplier) => () => void;
  show: () => number;
  subscribe: (listener: () => void) => () => void;
}>;

const CLOSED: QuotesAddSymbolHostSnapshot = Object.freeze({
  revision: 0,
  visible: false,
});

const QUOTES_ADD_SYMBOL_HOST_CONTROLLER_VERSION = 1;

export function createQuotesAddSymbolHostController(): QuotesAddSymbolHostController {
  const listeners = new Set<() => void>();
  const closeListeners = new Set<QuotesAddSymbolHostCloseListener>();
  let visualApplier: QuotesAddSymbolHostVisualApplier | null = null;
  let snapshot: QuotesAddSymbolHostSnapshot = CLOSED;

  const publish = (next: QuotesAddSymbolHostSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  return Object.freeze({
    getSnapshot: () => snapshot,

    hide: (revision?: number) => {
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }
      if (!snapshot.visible) {
        visualApplier?.(false);
        return false;
      }
      visualApplier?.(false);
      publish(Object.freeze({
        revision: snapshot.revision + 1,
        visible: false,
      }));
      closeListeners.forEach((listener) => listener());
      return true;
    },

    isVisible: () => snapshot.visible,

    onClosed: (listener) => {
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },

    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.visible);
      return () => {
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },

    show: () => {
      const revision = snapshot.revision + 1;
      visualApplier?.(true);
      publish(Object.freeze({
        revision,
        visible: true,
      }));
      return revision;
    },

    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

type QuotesAddSymbolHostControllerGlobal = typeof globalThis & {
  __rtx5QuotesAddSymbolHostController?: QuotesAddSymbolHostController;
  __rtx5QuotesAddSymbolHostControllerVersion?: number;
};

const controllerGlobal = globalThis as QuotesAddSymbolHostControllerGlobal;
const existing = controllerGlobal.__rtx5QuotesAddSymbolHostController;

export const quotesAddSymbolHostController =
  existing
    && controllerGlobal.__rtx5QuotesAddSymbolHostControllerVersion === QUOTES_ADD_SYMBOL_HOST_CONTROLLER_VERSION
    && typeof existing.show === 'function'
    ? existing
    : createQuotesAddSymbolHostController();

controllerGlobal.__rtx5QuotesAddSymbolHostController = quotesAddSymbolHostController;
controllerGlobal.__rtx5QuotesAddSymbolHostControllerVersion = QUOTES_ADD_SYMBOL_HOST_CONTROLLER_VERSION;

export function showQuotesAddSymbolHost(): number {
  return quotesAddSymbolHostController.show();
}

export function hideQuotesAddSymbolHost(revision?: number): boolean {
  return quotesAddSymbolHostController.hide(revision);
}
