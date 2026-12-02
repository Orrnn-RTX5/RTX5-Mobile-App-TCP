// ============================================================================
// FILE: src/api/email.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// Compatibility helper for mail/reply dispatches. Legacy `/email/send` does
// not exist on the RTX5 gateway; dispatches now delegate cleanly to the live
// `POST /api/v2/mail/reply` mailbox endpoint via `src/api/mail.ts`.
// ============================================================================

import { replyMail } from './mail';

/** Request body for mail reply / dispatch compatibility callers. */
export interface SendEmailRequest {
  account: string;
  to: string;
  to_name: string;
  subject: string;
  body: string;
  mail_id?: string | number;
}

/** Success response. */
export interface SendEmailResponse {
  success: boolean;
  message: string;
}

/**
 * Delegates email/mail replies to the authenticated broker mailbox endpoint
 * (`POST /api/v2/mail/reply`).
 */
export async function sendEmail(payload: SendEmailRequest): Promise<SendEmailResponse> {
  const result = await replyMail({
    mailId: payload.mail_id,
    account: payload.account,
    to: payload.to,
    toName: payload.to_name,
    subject: payload.subject,
    body: payload.body,
  });

  return {
    success: result.success,
    message: result.message,
  };
}
