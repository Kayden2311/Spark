import type { EmailMessage } from "../email-sender.js";
import { renderEmail } from "../layout.js";
import { plain } from "./format.js";

export interface PasswordResetEmailInput {
  displayName: string;
  /** Absolute link whose fragment carries the token, for example https://app/reset-password#token=... */
  resetUrl: string;
  expiresAt: Date;
}

const EXPIRY_FORMAT = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" });

export function passwordResetEmail(input: PasswordResetEmailInput): Omit<EmailMessage, "to"> {
  const name = plain(input.displayName);
  const expires = `${EXPIRY_FORMAT.format(input.expiresAt)} UTC`;
  const { html, text } = renderEmail({
    preheader: "Use this link to choose a new Spark password.",
    heading: "Reset your password",
    paragraphs: [
      `Hi ${name}, we received a request to reset your Spark password. The link works once and expires on ${expires}.`,
      "If you didn't ask for this, you can ignore this email — your password stays the same.",
    ],
    action: { label: "Choose a new password", url: input.resetUrl },
    footerNote: "You received this email because a password reset was requested for this address on Spark.",
  });
  return { subject: "Reset your Spark password", html, text };
}
