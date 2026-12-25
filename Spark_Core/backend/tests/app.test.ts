import { describe, expect, it } from "vitest";
import type { Redis } from "ioredis";

import { buildApp } from "../src/app.js";
import { loadAuthConfig, loadConfig, loadWorkerConfig } from "../src/config.js";

const config = loadConfig({ NODE_ENV: "test" });

function fakeRedis(failure?: Error): Redis {
  const counters = new Map<string, number>();
  const redis: Record<string, unknown> = {
    defineCommand(name: string) {
      if (name === "rateLimit") {
        redis[name] = (
          key: string,
          timeWindow: number,
          _max: number,
          _continueExceeding: boolean,
          _exponentialBackoff: boolean,
          callback: (error: Error | null, result?: number[]) => void,
        ) => {
          if (failure) return callback(failure);
          const count = (counters.get(key) ?? 0) + 1;
          counters.set(key, count);
          callback(null, [count, timeWindow]);
        };
      } else {
        redis[name] = (_key: string, callback: (error: null, result: number[]) => void) =>
          callback(null, [0, 0]);
      }
    },
  };
  return redis as unknown as Redis;
}

describe("Spark API", () => {
  it("serves a small, non-cacheable health response", async () => {
    const app = await buildApp({ config, rateLimit: false, logger: false });
    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-request-id"]).toBeDefined();
    expect(response.json()).toEqual({ status: "ok" });
    await app.close();
  });

  it("returns a sanitized problem response for unknown routes", async () => {
    const app = await buildApp({ config, rateLimit: false, logger: false });
    const response = await app.inject({ method: "GET", url: "/missing" });

    expect(response.statusCode).toBe(404);
    expect(response.headers["content-type"]).toContain("application/problem+json");
    expect(response.json()).toMatchObject({
      code: "not_found",
      status: 404,
      title: "Not Found",
    });
    await app.close();
  });

  it("publishes the health route in OpenAPI", async () => {
    const app = await buildApp({ config, rateLimit: false, logger: false });
    await app.ready();
    const operation = app.swagger().paths["/health"]?.get;
    expect(operation).toBeDefined();
    expect(operation?.responses?.["200"]?.headers).toHaveProperty("Cache-Control");
    expect(operation?.responses?.["200"]?.headers).toHaveProperty("X-Request-Id");
    await app.close();
  });

  it("limits normal traffic while leaving health available", async () => {
    const limitedConfig = { ...config, rateLimitMax: 1 };
    const app = await buildApp({ config: limitedConfig, logger: false, redis: fakeRedis() });
    app.get("/limited", async () => ({ ok: true }));

    expect((await app.inject({ method: "GET", url: "/limited" })).statusCode).toBe(200);
    const limited = await app.inject({ method: "GET", url: "/limited" });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
    expect((await app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    await app.close();
  });

  it("fails closed with a sanitized response when the limiter store fails", async () => {
    const app = await buildApp({
      config,
      logger: false,
      redis: fakeRedis(new Error("private Redis detail")),
    });
    app.get("/limited", async () => ({ ok: true }));

    const response = await app.inject({ method: "GET", url: "/limited" });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain("private Redis detail");
    expect(response.json()).toMatchObject({ code: "internal_error", status: 500 });
    await app.close();
  });

  it("keeps production transport requirements fail-closed", () => {
    const base = {
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://spark_app:secret@db.internal/spark",
      AUTH_SERVICE_URL: "https://auth.internal:4100",
      DATABASE_SSL: "true",
      REDIS_URL: "rediss://redis.internal:6380",
      CORS_ORIGINS: "https://spark.example",
      TRUSTED_PROXIES: "10.0.0.0/8",
      APP_BASE_URL: "https://spark.example",
    };

    expect(loadConfig(base).authServiceUrl).toBe("https://auth.internal:4100");
    expect(() => loadConfig({ ...base, AUTH_SERVICE_URL: undefined })).toThrow();
    expect(() => loadConfig({ ...base, AUTH_SERVICE_URL: "https://auth.internal:4100/path" })).toThrow();
    // The API process must never receive the login database credentials.
    expect(() => loadConfig({ ...base, AUTH_DATABASE_URL: "postgresql://spark_auth:secret@db.internal/spark" })).toThrow("must not be set for the API");
    expect(() => loadConfig({ ...base, MIGRATION_DATABASE_URL: "postgresql://spark_migrator:secret@db.internal/spark" })).toThrow("must not be set for the API");
    expect(() => loadConfig({ ...base, WORKER_DATABASE_URL: "postgresql://spark_worker:secret@db.internal/spark" })).toThrow("must not be set for the API");
    // Off-host auth traffic carries passwords and tokens, so it must be encrypted.
    expect(() => loadConfig({ ...base, AUTH_SERVICE_URL: "http://auth.internal:4100" })).toThrow("must use HTTPS");
    expect(loadConfig({ ...base, AUTH_SERVICE_URL: "http://127.0.0.1:4100" }).authServiceUrl).toBe("http://127.0.0.1:4100");
    expect(() => loadConfig({ ...base, DATABASE_SSL: "false" })).toThrow();
    expect(() => loadConfig({ ...base, REDIS_URL: "redis://redis.internal" })).toThrow();
    expect(() => loadConfig({ ...base, CORS_ORIGINS: "http://spark.example" })).toThrow();
    expect(() => loadConfig({ ...base, TRUSTED_PROXIES: "0.0.0.0/0" })).toThrow();
    // Rate-limited OAuth navigations redirect to the web app, so the API needs its origin.
    expect(loadConfig(base).appBaseUrl).toBe("https://spark.example");
    expect(() => loadConfig({ ...base, APP_BASE_URL: undefined })).toThrow("APP_BASE_URL");
  });

  it("keeps the auth process separate from runtime credentials", () => {
    const base = {
      NODE_ENV: "production",
      AUTH_DATABASE_URL: "postgresql://spark_auth:secret@db.internal/spark",
      DATABASE_SSL: "true",
      REDIS_URL: "rediss://redis.internal:6380",
      AUTH_TRUSTED_PROXIES: "10.0.0.5",
      APP_BASE_URL: "https://spark.example",
      API_BASE_URL: "https://api.spark.example",
    };

    expect(loadAuthConfig(base)).toMatchObject({ host: "127.0.0.1", port: 4100, trustedProxies: ["10.0.0.5"] });
    expect(() => loadAuthConfig({ ...base, DATABASE_URL: "postgresql://spark_app:secret@db.internal/spark" })).toThrow("must not be set for the auth process");
    expect(() => loadAuthConfig({ ...base, AUTH_DATABASE_URL: undefined })).toThrow();
    expect(() => loadAuthConfig({ ...base, AUTH_TRUSTED_PROXIES: undefined })).toThrow();
    expect(() => loadAuthConfig({ ...base, DATABASE_SSL: "false" })).toThrow();
    expect(() => loadAuthConfig({ ...base, MIGRATION_DATABASE_URL: "postgresql://spark_migrator:secret@db.internal/spark" })).toThrow("must not be set for the auth process");
    expect(() => loadAuthConfig({ NODE_ENV: "test", DATABASE_URL: "postgresql://spark_auth:x@127.0.0.1/spark" })).toThrow("different database role");
    expect(() => loadAuthConfig({ ...base, WORKER_DATABASE_URL: "postgresql://spark_worker:secret@db.internal/spark" })).toThrow("must not be set for the auth process");
  });

  it("configures OAuth providers, the mock switch and public URLs for the auth process", () => {
    const base = {
      NODE_ENV: "production",
      AUTH_DATABASE_URL: "postgresql://spark_auth:secret@db.internal/spark",
      DATABASE_SSL: "true",
      REDIS_URL: "rediss://redis.internal:6380",
      AUTH_TRUSTED_PROXIES: "10.0.0.5",
      APP_BASE_URL: "https://spark.example/",
      API_BASE_URL: "https://api.spark.example",
    };
    expect(loadAuthConfig(base)).toMatchObject({
      appBaseUrl: "https://spark.example",
      apiBaseUrl: "https://api.spark.example",
      oauthMock: false,
      googleClientId: undefined,
      githubClientId: undefined,
    });
    expect(loadAuthConfig({ ...base, GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret", GITHUB_CLIENT_ID: "hid", GITHUB_CLIENT_SECRET: "hsecret" })).toMatchObject({
      googleClientId: "gid",
      googleClientSecret: "gsecret",
      githubClientId: "hid",
      githubClientSecret: "hsecret",
    });
    expect(() => loadAuthConfig({ ...base, GOOGLE_CLIENT_ID: "gid" })).toThrow("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
    expect(() => loadAuthConfig({ ...base, GITHUB_CLIENT_SECRET: "x" })).toThrow("GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET");
    expect(() => loadAuthConfig({ ...base, OAUTH_MOCK: "1" })).toThrow("OAUTH_MOCK");
    // API_BASE_URL is optional: without it the OAuth callback goes through the app origin.
    expect(loadAuthConfig({ ...base, API_BASE_URL: undefined }).apiBaseUrl).toBe("https://spark.example");
    expect(() => loadAuthConfig({ ...base, API_BASE_URL: "http://api.spark.example" })).toThrow("API_BASE_URL must use HTTPS");
    expect(() => loadAuthConfig({ ...base, API_BASE_URL: "https://api.spark.example/x?y=1" })).toThrow("API_BASE_URL");
    expect(() => loadAuthConfig({ ...base, APP_BASE_URL: undefined })).toThrow("APP_BASE_URL");

    expect(loadAuthConfig({ NODE_ENV: "test" })).toMatchObject({
      appBaseUrl: "http://localhost:3000",
      apiBaseUrl: "http://localhost:3000",
      oauthMock: false,
    });
    expect(loadAuthConfig({ NODE_ENV: "test", APP_BASE_URL: "http://localhost:3100" }).apiBaseUrl).toBe("http://localhost:3100");
    expect(loadAuthConfig({ NODE_ENV: "test", OAUTH_MOCK: "1" }).oauthMock).toBe(true);
    expect(loadAuthConfig({ NODE_ENV: "test", OAUTH_MOCK: "0" }).oauthMock).toBe(false);
    // Whitespace-only provider values count as unset; real values are trimmed.
    expect(loadAuthConfig({ NODE_ENV: "test", GOOGLE_CLIENT_ID: "  ", GOOGLE_CLIENT_SECRET: "   " })).toMatchObject({ googleClientId: undefined, googleClientSecret: undefined });
    expect(loadAuthConfig({ NODE_ENV: "test", GITHUB_CLIENT_ID: " hid ", GITHUB_CLIENT_SECRET: " hsecret " })).toMatchObject({ githubClientId: "hid", githubClientSecret: "hsecret" });
  });

  it("gives the worker only its own credentials", () => {
    expect(loadWorkerConfig({ NODE_ENV: "test" })).toMatchObject({
      workerDatabaseUrl: "postgresql://spark_worker:spark_worker_local_only@127.0.0.1:5432/spark",
      smtpUrl: "smtp://127.0.0.1:1025",
      emailFrom: "Spark <no-reply@spark.local>",
      appBaseUrl: "http://localhost:3000",
    });
    expect(loadWorkerConfig({ NODE_ENV: "test", APP_BASE_URL: "http://localhost:3000/" }).appBaseUrl).toBe("http://localhost:3000");
    expect(() => loadWorkerConfig({ NODE_ENV: "test", APP_BASE_URL: "javascript:alert(1)" })).toThrow("APP_BASE_URL");
    expect(() => loadWorkerConfig({ NODE_ENV: "test", SMTP_URL: "http://127.0.0.1:1025" })).toThrow("SMTP_URL");
    expect(() => loadWorkerConfig({ NODE_ENV: "test", DATABASE_URL: "postgresql://spark_worker:x@127.0.0.1/spark" })).toThrow("different database role");
    const base = {
      NODE_ENV: "production",
      WORKER_DATABASE_URL: "postgresql://spark_worker:secret@db.internal/spark",
      DATABASE_SSL: "true",
      SMTP_URL: "smtps://user:pass@smtp.example.com:465",
      EMAIL_FROM: "Spark <no-reply@spark.example>",
      APP_BASE_URL: "https://app.spark.example",
    };
    expect(loadWorkerConfig(base)).toMatchObject({ appBaseUrl: "https://app.spark.example", databaseSsl: true, smtpRequireTls: true });
    // Production mail is always encrypted: smtps:// (implicit TLS) or smtp:// with STARTTLS required.
    expect(loadWorkerConfig({ ...base, SMTP_URL: "smtp://user:pass@smtp.example.com:587" }).smtpRequireTls).toBe(true);
    expect(() => loadWorkerConfig({ ...base, SMTP_URL: "smtp://smtp.example.com:587?ignoreTLS=true" })).toThrow("SMTP_URL");
    expect(() => loadWorkerConfig({ ...base, SMTP_URL: "smtps://smtp.example.com:465?tls.rejectUnauthorized=false" })).toThrow("SMTP_URL");
    expect(loadWorkerConfig({ NODE_ENV: "test" }).smtpRequireTls).toBe(false);
    expect(() => loadWorkerConfig({ ...base, WORKER_DATABASE_URL: undefined })).toThrow();
    expect(() => loadWorkerConfig({ ...base, SMTP_URL: undefined })).toThrow();
    expect(() => loadWorkerConfig({ ...base, APP_BASE_URL: "http://app.spark.example" })).toThrow("HTTPS");
    expect(() => loadWorkerConfig({ ...base, DATABASE_SSL: "false" })).toThrow();
    for (const name of ["DATABASE_URL", "AUTH_DATABASE_URL", "MIGRATION_DATABASE_URL"]) {
      expect(() => loadWorkerConfig({ ...base, [name]: "postgresql://other:secret@db.internal/spark" })).toThrow("must not be set for the worker process");
    }
  });
});
