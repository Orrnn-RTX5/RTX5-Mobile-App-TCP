// ============================================================================
// FILE: src/api/email.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module sends transactional emails (`POST /email/send`) through the
// trading gateway's configured SMTP server (used for welcome emails, trade
// confirmations, account statements, and security alerts).
//
// HOW THIS WORKS IN THE UI:
//   - Account Registration / Notifications / Support Flows:
//     Allows the app to trigger server-dispatched emails for an account and
//     surfaces a descriptive error message if the gateway returns a non-2xx
//     response.
// ============================================================================

/**
 * Platform Email Dispatch API (V2)
 * 
 * Proxies SMTP requests through the gateway for sending trade
 * confirmations and welcome emails directly to the user.
 */

// Import the authenticated session-isolated HTTP client wrapper
import { apiClient } from './apiClient';

/** Request body for POST /api/v1/email/send */
export interface SendEmailRequest {
  // Account login identifier associated with the email
  account: string;

  // Recipient email address
  to: string;

  // Recipient display name
  to_name: string;

  // Email subject line
  subject: string;

  // Email body content (plain text or HTML)
  body: string;
}

/** Success response */
export interface SendEmailResponse {
  // Whether the email was queued/sent successfully
  success: boolean;

  // Server status message
  message: string;
}

/**
 * Sends an email via MT5's configured SMTP server.
 * Proxied through the Gateway.
 *
 * POST /api/v1/email/send
 *
 * Use cases: welcome emails, trade confirmations, account statements, security alerts.
 */
export async function sendEmail(payload: SendEmailRequest): Promise<SendEmailResponse> {
  // Send POST request to `/email/send` with the JSON email payload
  const response = await apiClient('/email/send', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  // Handle non-2xx HTTP responses by extracting any JSON error message
  if (!response.ok) {
    let errorMsg = 'Failed to send email';
    try {
      const errorData = await response.json();
      errorMsg = errorData.message || errorData.error || errorMsg;
    } catch (e) {
      // Response may not be JSON (e.g. 502 returns HTML)
    }

    throw new Error(`API Error ${response.status}: ${errorMsg}`);
  }

  // Parse and return the JSON SendEmailResponse
  return response.json();
}
