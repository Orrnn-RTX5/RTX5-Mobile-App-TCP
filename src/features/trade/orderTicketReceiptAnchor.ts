// =============================================================================
// FILE: src/features/trade/orderTicketReceiptAnchor.ts
//
// WHAT THIS FILE DOES (in simple words):
// Tracks the screen coordinates of the Order Ticket's scroll viewport and Buy/
// Sell action buttons so order-confirmation receipt toasts appear neatly right
// above the action buttons without covering them.
//
// WHY THIS EXISTS:
// Uses a tiny external pub/sub store instead of React `useState` on the Order
// Ticket screen so scrolling the ticket never forces the entire Order Ticket
// form to re-render; only the floating receipt overlay subscribes to placement
// changes.
// =============================================================================

// Raw layout measurements collected from the Order Ticket container, scroll area, and action bar.
type ReceiptGeometry = {
  rootHeight: number;
  viewportTop: number;
  viewportHeight: number;
  actionsTop: number;
  scrollOffset: number;
};

// Computed vertical bounding box (`top` and `bottom` insets) where the receipt popup can sit safely.
export type OrderTicketReceiptPlacement = Readonly<{ top: number; bottom: number }> | null;

// External store handle returned by `createOrderTicketReceiptAnchor`.
export type OrderTicketReceiptAnchor = ReturnType<typeof createOrderTicketReceiptAnchor>;

// Creates a lightweight external pub/sub store that notifies only when the receipt's box actually moves.
/** Publish only popup placement changes; scrolling never rerenders the ticket. */
export function createOrderTicketReceiptAnchor() {
  const geometry: ReceiptGeometry = {
    rootHeight: 0, viewportTop: 0, viewportHeight: 0, actionsTop: Number.NaN, scrollOffset: 0,
  };

  let placement: OrderTicketReceiptPlacement = null;
  const listeners = new Set<() => void>();

  return {
    // Subscribes a listener (e.g., React external-store hook) and returns an unsubscribe cleanup.
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },

    // Returns the latest computed receipt bounds (or null if the action buttons are scrolled off-screen).
    getSnapshot: () => placement,

    // Merges a partial layout/scroll update and notifies subscribers only if `top` or `bottom` changed.
    update(patch: Partial<ReceiptGeometry>) {
      Object.assign(geometry, patch);
      const { rootHeight, viewportTop, viewportHeight, actionsTop, scrollOffset } = geometry;
      const buttonTop = viewportTop + actionsTop - scrollOffset;
      const top = viewportTop + 8;

      // Anchor the receipt above the Buy/Sell buttons only while those buttons are inside the visible viewport.
      const next = [rootHeight, viewportTop, viewportHeight, actionsTop, scrollOffset].every(Number.isFinite)
        && rootHeight > 0 && viewportHeight > 0 && buttonTop > top + 8
        && buttonTop <= viewportTop + viewportHeight
        ? { top, bottom: rootHeight - buttonTop + 8 }
        : null;

      if (placement?.top === next?.top && placement?.bottom === next?.bottom) return;
      placement = next;
      listeners.forEach(listener => listener());
    },
  };
}
