// ============================================================================
// FILE: src/query/quoteCommitProvenance.ts
// PURPOSE: Session-provenance gate (`commitQuoteSnapshotIfSessionCurrent`) for
//          deferred/frame-batched React quote state updates. Ensures that a
//          tick received before an account switch or credential rotation can
//          never commit into React state on a later frame.
// ============================================================================

// Import session provenance validator and type from the active broker session module.
import {
  isActiveBrokerSessionProvenanceCurrent,
  type ActiveBrokerSessionProvenance,
} from '../state/activeBrokerSession';

/** Executes a queued React quote commit only for its originating session. */
export const commitQuoteSnapshotIfSessionCurrent = (
  provenance: ActiveBrokerSessionProvenance | null | undefined,
  commit: () => void,
): boolean => {
  // Reject the commit if `provenance` is missing or no longer matches the active session's epoch and credentials.
  if (!provenance || !isActiveBrokerSessionProvenanceCurrent(provenance)) {
    return false;
  }

  // Execute the caller's state-commit callback and report success.
  commit();
  return true;
};
