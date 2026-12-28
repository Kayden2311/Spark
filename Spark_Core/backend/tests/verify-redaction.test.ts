import { describe, expect, it } from "vitest";

import { redactLogLine, redactValue } from "../../verify/evidence.mjs";
import { isErrorLogLine } from "../../verify/runtime.mjs";

describe("verify-spark log and value redaction", () => {
  it.each([
    ["single-quoted Node object password", "password: 'x'", "x"],
    ["single-quoted Node object token", "token: 'x'", "x"],
    ["double-quoted Node object SECRET", 'SECRET: "x"', "x"],
    ["Node util.inspect object", "{ email: 'a@b.test', password: 'pw-1', token: 'tok-1', SECRET: \"sec-1\" }", "pw-1"],
    ["prefixed env variable", "AUTH_SECRET=env-secret-value", "env-secret-value"],
    ["parenthesized token query/log", "failed request (token=paren-tok-123) on signup", "paren-tok-123"],
    ["URL-encoded token link", "redirect=%2Fverify-email%3Ftoken%3Denc-tok-999%26next%3Dhome", "enc-tok-999"],
    ["URL-encoded code param", "callback=%2Foauth%3Fcode%3Denc-code-777", "enc-code-777"],
    ["database URI password containing @", "Error connecting to postgresql://u:p@ss@host:5432/spark", "p@ss"],
    ["database URI password with multiple @", "postgresql://u:a@b@c@db.local/spark", "a@b@c"],
    ["JSON secret fields", '{"level":50,"msg":"boom","password":"json-pw","token":"json-tok","SECRET":"json-sec"}', "json-pw"],
    ["Bearer header", "Authorization: Bearer my-jwt-token", "my-jwt-token"],
    ["Basic header", "Authorization: Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"],
    ["Set-Cookie header", "Set-Cookie: spark_session=cookie-val; HttpOnly; Path=/", "cookie-val"],
    ["hash token fragment", "https://localhost:3060/verify-email#token=frag-secret", "frag-secret"],
    ["40+ char hex token", `hash=${"a".repeat(64)}`, "a".repeat(64)],
  ])("redacts %s in redactLogLine", (_label, line, secret) => {
    const out = redactLogLine(line);
    expect(out).not.toContain(secret);
    expect(out).toContain("[redacted]");
  });

  it("redacts URI passwords with @ without eating the path", () => {
    expect(redactLogLine("postgresql://u:p@ss@host/path/with@sign")).toBe("postgresql://u:[redacted]@host/path/with@sign");
    expect(redactLogLine("redirect=%2Fverify-email%3Ftoken%3Denc-tok-999%26next%3Dhome")).toBe(
      "redirect=%2Fverify-email%3Ftoken%3D[redacted]%26next%3Dhome",
    );
  });

  it("redacts every secret in a Node object string", () => {
    const out = redactLogLine("{ email: 'founder@spark.test', password: 'pw-1', token: 'tok-1', SECRET: \"sec-1\" }");
    expect(out).not.toContain("pw-1");
    expect(out).not.toContain("tok-1");
    expect(out).not.toContain("sec-1");
    expect(out).toContain("founder@spark.test");
  });

  it("preserves the same string redaction in redactValue", () => {
    for (const [input, secret] of [
      ["password: 'x'", "x"],
      ["token: 'x'", "x"],
      ['SECRET: "x"', "x"],
      ["AUTH_SECRET=env-secret-value", "env-secret-value"],
      ["(token=paren-tok-123)", "paren-tok-123"],
      ["https://localhost:3060/verify-email%3Ftoken%3Denc-tok-999", "enc-tok-999"],
      ["postgresql://u:p@ss@host/spark", "p@ss"],
    ] as const) {
      const out = redactValue(input) as string;
      expect(out).not.toContain(secret);
      expect(out).toContain("[redacted]");
    }
    expect(redactValue("(token=paren-tok-123)")).toBe("(token=[redacted])");
  });

  it("does not redact normal log lines", () => {
    const normalLines = [
      "GET /login 200 in 18ms",
      "POST /api/v1/auth/password/sign-in 401 in 12ms",
      "Error: auth_register_password failed on row insert",
      "Error: invalid input on field timezone",
      "Worker started on port 4060",
      "PostgreSQL error errcode=23514: Invalid IANA timezone",
      "status=500 duration=42ms path=/api/v1/me",
      "{ email: 'founder@spark.test', status: 400, message: 'Invalid timezone', count: 3 }",
      '{"level":50,"msg":"Request failed","statusCode":500,"code":"internal_error","reqId":"req-12"}',
      "https://spark.app/pricing?plan=pro",
      "commit=587f709 id=22222222-2222-4222-8222-222222222222",
      "tokenizer=enabled description='hello world'",
    ];
    for (const line of normalLines) {
      expect(redactLogLine(line)).toBe(line);
      expect(redactValue(line)).toBe(line);
    }
  });

  it("detects error log lines without capturing routine info logs", () => {
    expect(isErrorLogLine('{"level":30,"msg":"Worker started"}', "stdout")).toBe(false);
    expect(isErrorLogLine('{"level":40,"msg":"Rate limit hit"}', "stdout")).toBe(true);
    expect(isErrorLogLine('{"level":50,"msg":"Boom"}', "stdout")).toBe(true);
    expect(isErrorLogLine("⨯ TypeError: Cannot read properties of undefined", "stdout")).toBe(true);
    expect(isErrorLogLine("plain stderr line", "stderr")).toBe(true);
    expect(isErrorLogLine("GET /login 200 in 12ms", "stdout")).toBe(false);
  });
});
