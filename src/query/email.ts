// ============================================================================
// FILE: src/query/email.ts
// PURPOSE: TanStack Query mutation hook (`useSendEmail`) for sending emails
//          through the broker gateway's MT5 SMTP endpoint, bound to the active
//          broker session namespace.
// ============================================================================

/**
 * Core module: email.ts
 */

// Import TanStack Query's `useMutation` hook.
import { useMutation } from '@tanstack/react-query';

// Import the email API sender function and request/response DTO types.
import { sendEmail, SendEmailRequest, SendEmailResponse } from '../api/email';

// Import session-scoping helpers so email mutations are tied to the originating broker session.
import {
  getSessionQueryCacheNamespace,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

/**
 * TanStack Mutation hook for sending emails via MT5 SMTP.
 *
 * Usage:
 * ```ts
 * const { mutate: send, isPending } = useSendEmail();
 * send({ account: '', to: 'user@example.com', to_name: 'User', subject: 'Hello', body: 'Welcome!' });
 * ```
 */
export function useSendEmail() {
  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the immutable cache namespace for this session.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Register and return the mutation hook.
  return useMutation<SendEmailResponse, Error, SendEmailRequest>({
    // Run the email send request inside `runSessionBoundQuery` to guard against session switches.
    mutationFn: (payload) => runSessionBoundQuery(
      cacheNamespace,
      () => sendEmail(payload),
    ),
  });
}
