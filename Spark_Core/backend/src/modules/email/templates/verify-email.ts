import type { EmailMessage } from "../email-sender.js";
import { renderEmail } from "../layout.js";
import { plain } from "./format.js";

export interface VerifyEmailInput {
  displayName: string;
  /** Absolute link whose fragment carries the token, for example https://app/verify-email#token=... */
  verifyUrl: string;
  expiresAt: Date;
}

const EXPIRY_FORMAT = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" });

export function verifyEmailEmail(input: VerifyEmailInput): Omit<EmailMessage, "to"> {
  const name = plain(input.displayName);
  const expires = `${EXPIRY_FORMAT.format(input.expiresAt)} UTC`;
  const { html, text } = renderEmail({
    preheader: "Confirm this email address to finish setting up your Spark account.",
    heading: "Confirm your email",
    paragraphs: [
      `Hi ${name}, confirm this email address to start using your Spark account.`,
      `This link expires on ${expires}. If you did not create a Spark account, you can ignore this email.`,
    ],
    action: { label: "Confirm email", url: input.verifyUrl },
    // No settings link: the recipient cannot reach settings before the address is confirmed.
    footerNote: "You received this email because this address was used to create a Spark account.",
  });
  return { subject: "Confirm your email for Spark", html, text };
}
