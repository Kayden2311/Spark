import { createHash, randomBytes } from "node:crypto";

/** RFC 7636 code verifier: 32 random bytes as unpadded base64url (43 characters). */
export function createCodeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

/** RFC 7636 S256 challenge: base64url(SHA-256(verifier)) without padding. */
export function codeChallengeS256(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}
