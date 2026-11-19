import { randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";

import { hashSessionToken } from "../../infrastructure/database/session.js";
import type { EmailMessage, EmailSender } from "../email/email-sender.js";
import { passwordResetEmail } from "../email/templates/password-reset.js";
import { verifyEmailEmail } from "../email/templates/verify-email.js";
import { DEFAULT_LEASE_SECONDS, EVENT_START_BUDGET_MS, TOKEN_ISSUE_BUDGET_MS, retryDelayMs } from "./dispatcher.js";

export interface AccountEmailDeps {
  pool: Pool;
  sender: EmailSender;
  appBaseUrl: string;
  now?: () => Date;
  batchSize?: number;
  leaseSeconds?: number;
}

export type AccountEmailResult = {
  claimed: number;
  sent: number;
  /** Deliveries recorded as failed attempts (retried later, or failed for good after the fifth). */
  failed: number;
  /** Settlements refused because the lease had passed to another worker or the token was settled meanwhile. */
  leaseLost: number;
};

interface ClaimedAccountEmail {
  id: string;
  purpose: string;
  email: string;
  display_name: string;
  expires_at: Date;
  attempts: number;
}

export const ACCOUNT_EMAIL_BATCH_SIZE = 5;

/**
 * Sends the verification and password reset emails queued as account tokens. Per row: a fresh 32 byte
 * token is generated, only its SHA-256 is stored (replacing the placeholder, which also invalidates any
 * earlier link of that row), then the email goes out with the raw token in the link fragment. The raw
 * token lives only in this function's memory and the email. Delivery is at least once; a failed send is
 * retried with backoff through worker_settle_account_email, which fails the row at the fifth attempt.
 * Errors are recorded as short codes only.
 */
export async function runAccountEmailsOnce(deps: AccountEmailDeps): Promise<AccountEmailResult> {
  const { pool, sender, appBaseUrl, now = () => new Date(), batchSize = ACCOUNT_EMAIL_BATCH_SIZE, leaseSeconds = DEFAULT_LEASE_SECONDS } = deps;
  const lockToken = randomUUID();
  // Measured from before the claim, so the local deadline is never later than the database's.
  const deadline = now().getTime() + leaseSeconds * 1000;
  const remainingMs = () => deadline - now().getTime();
  const claimed = await pool.query<ClaimedAccountEmail>(
    "SELECT id, purpose, email, display_name, expires_at, attempts FROM spark.worker_claim_account_emails($1, $2, $3)",
    [lockToken, batchSize, leaseSeconds],
  );
  let sent = 0;
  let failed = 0;
  let leaseLost = 0;

  async function settle(id: string, status: "sent" | "retry", code: string | null, attempts: number): Promise<boolean> {
    const retryAt = status === "retry" ? new Date(now().getTime() + retryDelayMs(attempts)) : null;
    const settled = await pool.query<{ done: boolean }>(
      "SELECT spark.worker_settle_account_email($1, $2, $3, $4, $5) AS done",
      [id, lockToken, status, code, retryAt],
    );
    return settled.rows[0]?.done === true;
  }

  for (const row of claimed.rows) {
    // Leave the rest claimed; they are claimed again after the lease expires.
    if (remainingMs() < EVENT_START_BUDGET_MS) break;
    const token = randomBytes(32).toString("hex");
    let message: Omit<EmailMessage, "to">;
    try {
      message = row.purpose === "reset_password"
        ? passwordResetEmail({ displayName: row.display_name, resetUrl: `${appBaseUrl}/reset-password#token=${token}`, expiresAt: row.expires_at })
        : verifyEmailEmail({ displayName: row.display_name, verifyUrl: `${appBaseUrl}/verify-email#token=${token}`, expiresAt: row.expires_at });
    } catch {
      if (await settle(row.id, "retry", "template_error", row.attempts)) failed += 1;
      else leaseLost += 1;
      continue;
    }
    // Issuing replaces the previous hash, so only do it when the send can still finish within the lease.
    if (remainingMs() < TOKEN_ISSUE_BUDGET_MS) break;
    const issued = await pool.query<{ issued: boolean }>(
      "SELECT spark.worker_issue_account_token($1, $2, $3) AS issued",
      [row.id, lockToken, hashSessionToken(token)],
    );
    // Lease lost, or the token was consumed, superseded or expired since the claim: nothing to send.
    if (issued.rows[0]?.issued !== true) {
      leaseLost += 1;
      continue;
    }
    try {
      await sender.send({ to: row.email, ...message });
    } catch {
      if (await settle(row.id, "retry", "smtp_error", row.attempts)) failed += 1;
      else leaseLost += 1;
      continue;
    }
    if (await settle(row.id, "sent", null, row.attempts)) sent += 1;
    else leaseLost += 1;
  }
  return { claimed: claimed.rows.length, sent, failed, leaseLost };
}
