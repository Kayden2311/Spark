import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { json, mockApi } from "./account-fixtures";
import ForgotPasswordPage from "../src/app/forgot-password/page";

const NEUTRAL = "If an account exists for that email, we sent a reset link.";

afterEach(() => vi.unstubAllGlobals());

describe("ForgotPasswordPage", () => {
  it("rejects an invalid email without calling the API", async () => {
    const calls = mockApi({});
    render(<ForgotPasswordPage />);
    await userEvent.type(screen.getByLabelText("Email"), "not-an-email");
    await userEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(screen.getByRole("alert")).toHaveTextContent("valid email");
    expect(calls).toEqual([]);
  });

  it("requests a reset and shows the neutral message", async () => {
    const calls = mockApi({ "POST /api/v1/auth/password/forgot": json({ status: "sent_if_exists" }, 202) });
    render(<ForgotPasswordPage />);
    await userEvent.type(screen.getByLabelText("Email"), "someone@startup.io");
    await userEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByRole("status")).toHaveTextContent(NEUTRAL);
    expect(calls[0].body).toEqual({ email: "someone@startup.io" });
  });

  it("shows exactly the same message for an unknown address", async () => {
    mockApi({ "POST /api/v1/auth/password/forgot": json({ status: "sent_if_exists" }, 202) });
    render(<ForgotPasswordPage />);
    await userEvent.type(screen.getByLabelText("Email"), "nobody@nowhere.example");
    await userEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByRole("status")).toHaveTextContent(NEUTRAL);
  });

  it("asks to wait when the address was requested too often", async () => {
    mockApi({ "POST /api/v1/auth/password/forgot": json({ code: "rate_limit_exceeded" }, 429, { "Retry-After": "3600" }) });
    render(<ForgotPasswordPage />);
    await userEvent.type(screen.getByLabelText("Email"), "someone@startup.io");
    await userEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests. Try again in 1 hour.");
  });
});
