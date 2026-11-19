import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { createMemorySender } from "../src/modules/email/memory-sender.js";
import type { EmailSender } from "../src/modules/email/email-sender.js";
import { runAccountEmailsOnce } from "../src/modules/outbox/account-emails.js";
import { fakePool } from "./fake-pool.js";
import type { QueryHandler } from "./fake-pool.js";

const now = new Date("2026-11-19T10:00:00Z");
const base = "http://localhost:3000";
const row = (purpose: string, n = 1, attempts = 1) => ({
  id: `0b6c2f4e-0000-4000-8000-00000000000${n}`, purpose, email: `user${n}@example.com`, display_name: `User ${n}`,
  expires_at: new Date("2026-11-20T10:00:00Z"), attempts,
});

function setup(claimed: unknown[], overrides: Array<[string, QueryHandler]> = []) {
  return fakePool([
    ...overrides,
    ["worker_claim_account_emails", () => claimed],
    ["worker_issue_account_token", () => [{ issued: true }]],
    ["worker_settle_account_email", () => [{ done: true }]],
  ]);
}
const callsTo = (calls: Array<{ sql: string; params: unknown[] }>, fragment: string) => calls.filter((call) => call.sql.includes(fragment));
const run = (pool: Parameters<typeof runAccountEmailsOnce>[0]["pool"], sender: EmailSender, clock: () => Date = () => now) =>
  runAccountEmailsOnce({ pool, sender, appBaseUrl: base, now: clock });
/** A clock that reads the given millisecond offsets from `now` in order, then keeps the last one. */
const clockAt = (...offsets: number[]) => {
  let index = 0;
  return () => new Date(now.getTime() + offsets[Math.min(index++, offsets.length - 1)]!);
};

describe("account emails", () => {
  it("sends one email per claimed row and stores the SHA-256 of the emailed token", async () => {
    const { pool, calls } = setup([row("verify_email", 1), row("reset_password", 2)]);
    const sender = createMemorySender();
    const result = await run(pool, sender);
    expect(result).toEqual({ claimed: 2, sent: 2, failed: 0, leaseLost: 0 });
    expect(sender.sent.map((message) => [message.to, message.subject])).toEqual([
      ["user1@example.com", "Confirm your email for Spark"],
      ["user2@example.com", "Reset your Spark password"],
    ]);
    const claim = callsTo(calls, "worker_claim_account_emails")[0]!;
    expect(claim.params.slice(1)).toEqual([5, 300]);
    const issued = callsTo(calls, "worker_issue_account_token");
    expect(issued).toHaveLength(2);
    const links = [
      /http:\/\/localhost:3000\/verify-email#token=([0-9a-f]{64})(?![0-9a-f])/u,
      /http:\/\/localhost:3000\/reset-password#token=([0-9a-f]{64})(?![0-9a-f])/u,
    ];
    sender.sent.forEach((message, index) => {
      const token = links[index]!.exec(message.text)![1]!;
      expect(message.html).toContain(`#token=${token}`);
      expect(issued[index]!.params).toEqual([row("x", index + 1).id, claim.params[0], createHash("sha256").update(token).digest()]);
      expect(JSON.stringify(calls.map((call) => call.params))).not.toContain(token);
    });
    const settled = callsTo(calls, "worker_settle_account_email");
    expect(settled.map((call) => call.params)).toEqual([
      [row("x", 1).id, claim.params[0], "sent", null, null],
      [row("x", 2).id, claim.params[0], "sent", null, null],
    ]);
    // The token is issued before the send is settled.
    expect(calls.findIndex((call) => call.sql.includes("worker_issue_account_token")))
      .toBeLessThan(calls.findIndex((call) => call.sql.includes("worker_settle_account_email")));
  });

  it("records smtp_error with backoff and keeps going", async () => {
    const { pool, calls } = setup([row("verify_email", 1, 2), row("verify_email", 2)]);
    let sends = 0;
    const sender: EmailSender = {
      send: async () => {
        if (sends++ === 0) throw new Error("550 user1@example.com refused");
        return { messageId: null };
      },
    };
    const result = await run(pool, sender);
    expect(result).toEqual({ claimed: 2, sent: 1, failed: 1, leaseLost: 0 });
    const settled = callsTo(calls, "worker_settle_account_email");
    expect(settled[0]!.params.slice(2, 4)).toEqual(["retry", "smtp_error"]);
    expect(settled[0]!.params[4]).toEqual(new Date(now.getTime() + 4 * 60_000));
    expect(settled[1]!.params.slice(2)).toEqual(["sent", null, null]);
    expect(JSON.stringify(calls.map((call) => call.params))).not.toContain("refused");
  });

  it("counts a refused issue or settle as lease lost and sends nothing for a refused issue", async () => {
    const refusedIssue = setup([row("verify_email")], [["worker_issue_account_token", () => [{ issued: false }]]]);
    const sender = createMemorySender();
    expect(await run(refusedIssue.pool, sender)).toEqual({ claimed: 1, sent: 0, failed: 0, leaseLost: 1 });
    expect(sender.sent).toEqual([]);
    expect(callsTo(refusedIssue.calls, "worker_settle_account_email")).toHaveLength(0);

    const refusedSettle = setup([row("reset_password")], [["worker_settle_account_email", () => [{ done: false }]]]);
    expect(await run(refusedSettle.pool, createMemorySender())).toEqual({ claimed: 1, sent: 0, failed: 0, leaseLost: 1 });
  });

  it("does not start a row with under 90 seconds of lease left", async () => {
    // Clock reads: deadline (t0), then the start check 220 s later leaves 80 s.
    const { pool, calls } = setup([row("verify_email")]);
    const sender = createMemorySender();
    expect(await run(pool, sender, clockAt(0, 220_000))).toEqual({ claimed: 1, sent: 0, failed: 0, leaseLost: 0 });
    expect(callsTo(calls, "worker_issue_account_token")).toHaveLength(0);
    expect(sender.sent).toEqual([]);
  });

  it("never issues a token with under 60 seconds of lease left", async () => {
    // Clock reads: deadline (t0), start check at 100 s left (passes), issue check at 55 s left (refuses).
    const { pool, calls } = setup([row("verify_email")]);
    const sender = createMemorySender();
    expect(await run(pool, sender, clockAt(0, 200_000, 245_000))).toEqual({ claimed: 1, sent: 0, failed: 0, leaseLost: 0 });
    expect(callsTo(calls, "worker_issue_account_token")).toHaveLength(0);
    expect(callsTo(calls, "worker_settle_account_email")).toHaveLength(0);
    expect(sender.sent).toEqual([]);
  });

  it("returns zero counts when nothing is claimed", async () => {
    const { pool } = setup([]);
    expect(await run(pool, createMemorySender())).toEqual({ claimed: 0, sent: 0, failed: 0, leaseLost: 0 });
  });
});
