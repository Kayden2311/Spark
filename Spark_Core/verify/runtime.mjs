import { spawn, execFileSync } from "node:child_process";

import { assertLocalUrl, backendDir, checkPortFree, frontendDir, requireFromBackend, waitForHttp } from "./env.mjs";

const { Redis } = requireFromBackend("ioredis");

const LOCK_KEY = "verify:spark:lock";
const LOCK_TTL_SECONDS = 1800;

function redisUrlForDb(raw, db) {
  const url = assertLocalUrl(raw, "Redis database URL");
  url.pathname = `/${db}`;
  return url.toString();
}

const CLAIM_DB_LUA = `
if redis.call('DBSIZE') ~= 0 then return 0 end
if redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[2]), 'NX') then return 1 end
return 0
`;

const RELEASE_DB_LUA = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return -1 end
local keys = redis.call('KEYS', '*')
for i = 1, #keys do
  local k = keys[i]
  if k ~= KEYS[1] and not (string.match(k, '^spark%-api%-rate%-limit%-') or string.match(k, '^spark%-auth%-rate%-limit%-') or string.match(k, '^oauth:')) then
    redis.call('DEL', KEYS[1])
    return -2
  end
end
redis.call('FLUSHDB')
return 1
`;

export async function claimRedisDb(rawRedisUrl, runId) {
  const base = assertLocalUrl(rawRedisUrl, "Redis reservation");
  const probe = new Redis(base.toString(), {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
  });
  await probe.connect();
  try {
    const databases = await probe.config("GET", "databases").catch(() => ["databases", "16"]);
    const count = Number(databases[1] ?? 16);
    for (let db = 1; db < count; db += 1) {
      try {
        await probe.select(db);
      } catch (error) {
        if (/out of range/i.test(error instanceof Error ? error.message : String(error))) break;
        throw error;
      }
      const claimed = await probe.eval(CLAIM_DB_LUA, 1, LOCK_KEY, runId, String(LOCK_TTL_SECONDS));
      if (Number(claimed) === 1) {
        return { db, url: redisUrlForDb(rawRedisUrl, db) };
      }
    }
    throw new Error(`No empty Redis database available in 1..${count - 1}.`);
  } finally {
    probe.disconnect();
  }
}

export async function releaseRedisDb(rawRedisUrl, db, runId) {
  if (!Number.isInteger(db) || db < 1) {
    throw new Error(`Refusing to flush unsafe Redis DB index: ${db}`);
  }
  const client = new Redis(redisUrlForDb(rawRedisUrl, db), {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
  });
  try {
    await client.connect();
    const result = Number(await client.eval(RELEASE_DB_LUA, 1, LOCK_KEY, runId));
    if (result === -1) {
      throw new Error(`Refusing to flush Redis DB ${db}: lock owner mismatch.`);
    }
    if (result === -2) {
      throw new Error(`Refusing to flush Redis DB ${db}: unexpected foreign key present (lock removed).`);
    }
  } finally {
    client.disconnect();
  }
}

function killProcessTree(child) {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const pid = child.pid;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    child.once("exit", finish);

    if (process.platform === "win32") {
      try {
        execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", timeout: 10_000 });
      } catch {
        // Process already exited between the check and taskkill.
      }
      setTimeout(finish, 300);
      return;
    }

    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      finish();
      return;
    }
    const timer = setTimeout(() => {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // Already exited.
      }
      finish();
    }, 5_000);
    child.once("exit", () => {
      clearTimeout(timer);
      finish();
    });
  });
}

function isRunning(child) {
  return Boolean(child && child.exitCode === null && child.signalCode === null);
}

const ERROR_LOG_SERVICES = ["auth", "api", "worker", "web"];
const MAX_ERROR_LOG_LINES = 200;
const ERROR_LINE_PATTERN = /(?:⨯|\b(?:error|err|fatal|panic|unhandled|exception|failed|failure|timeout|timed out|canceled|cancelled|econnrefused|enotfound|etimedout)\b|\bHTTP\s+5\d\d\b)/i;

export function isErrorLogLine(line, stream) {
  const trimmed = String(line).trim();
  if (!trimmed) return false;
  if (stream === "stderr") return true;
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.level === "number") return parsed.level >= 40;
        if ("err" in parsed || "error" in parsed) return true;
        return false;
      }
    } catch {
      // Treat malformed JSON lines as plain text.
    }
  }
  return ERROR_LINE_PATTERN.test(trimmed);
}

export class SparkRuntime {
  constructor(config, runId) {
    this.config = config;
    this.runId = runId;
    this.children = [];
    this.redisDb = null;
    this.redisUrl = null;
    this.logs = new Map();
    this.errorLogs = new Map(ERROR_LOG_SERVICES.map((name) => [name, []]));
    this._pendingLines = new Map();
    this._stopPromise = null;
  }

  _recordLine(name, stream, line) {
    if (!isErrorLogLine(line, stream)) return;
    let bucket = this.errorLogs.get(name);
    if (!bucket) {
      bucket = [];
      this.errorLogs.set(name, bucket);
    }
    bucket.push({ at: new Date().toISOString(), stream, text: line });
    if (bucket.length > MAX_ERROR_LOG_LINES) bucket.shift();
  }

  _consumeChunk(name, stream, text) {
    const key = `${name}:${stream}`;
    const combined = (this._pendingLines.get(key) || "") + text;
    const parts = combined.split(/\r?\n/);
    this._pendingLines.set(key, parts.pop() || "");
    for (const line of parts) {
      this._recordLine(name, stream, line);
    }
  }

  getErrorLogs() {
    const out = {};
    for (const name of ERROR_LOG_SERVICES) {
      const entries = [...(this.errorLogs.get(name) || [])];
      for (const stream of ["stdout", "stderr"]) {
        const trailing = (this._pendingLines.get(`${name}:${stream}`) || "").trim();
        if (trailing && isErrorLogLine(trailing, stream)) {
          entries.push({ at: new Date().toISOString(), stream, text: trailing });
        }
      }
      out[name] = entries.slice(-MAX_ERROR_LOG_LINES);
    }
    return out;
  }

  _spawn(name, args, cwd, env) {
    const child = spawn(process.execPath, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    const buffer = [];
    const onData = (stream) => (chunk) => {
      const text = chunk.toString("utf8");
      buffer.push(text);
      if (buffer.length > 200) buffer.shift();
      this._consumeChunk(name, stream, text);
    };
    child.stdout.on("data", onData("stdout"));
    child.stderr.on("data", onData("stderr"));
    this.logs.set(name, buffer);
    this.children.push({ name, child, pid: child.pid });
    return child;
  }

  async _waitForLog(name, child, pattern, timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!isRunning(child)) {
        throw new Error(`${name} exited early (code ${child.exitCode}).\n${(this.logs.get(name) || []).join("")}`);
      }
      const joined = (this.logs.get(name) || []).join("");
      if (pattern.test(joined)) return;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`${name} did not report ready within ${timeoutMs}ms.\n${(this.logs.get(name) || []).join("")}`);
  }

  async start() {
    assertLocalUrl(this.config.databaseUrl, "API database");
    assertLocalUrl(this.config.authDatabaseUrl, "auth database");
    assertLocalUrl(this.config.workerDatabaseUrl, "worker database");
    assertLocalUrl(this.config.smtpUrl, "SMTP");
    const claimed = await claimRedisDb(this.config.redisUrl, this.runId);
    this.redisDb = claimed.db;
    this.redisUrl = claimed.url;

    const baseBackendEnv = {
      ...process.env,
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: String(this.config.apiPort),
      AUTH_HOST: "127.0.0.1",
      AUTH_PORT: String(this.config.authPort),
      AUTH_SERVICE_URL: this.config.authBaseUrl,
      APP_BASE_URL: this.config.webBaseUrl,
      CORS_ORIGINS: `http://127.0.0.1:${this.config.webPort},http://localhost:${this.config.webPort}`,
      REDIS_URL: this.redisUrl,
      SMTP_URL: this.config.smtpUrl,
      LOG_LEVEL: "warn",
    };
    // Worker reads stdout JSON line for "Worker started", which requires LOG_LEVEL=info.
    const workerEnv = { ...baseBackendEnv, LOG_LEVEL: "info" };
    const webEnv = {
      ...process.env,
      PORT: String(this.config.webPort),
      SPARK_API_ORIGIN: this.config.apiBaseUrl,
      NEXT_TELEMETRY_DISABLED: "1",
    };

    try {
      const auth = this._spawn("auth", ["--env-file-if-exists=../.env", "--import", "tsx", "src/auth-server.ts"], backendDir, baseBackendEnv);
      await waitForHttp(`${this.config.authBaseUrl}/health`, {
        timeoutMs: 30_000,
        isAlive: () => isRunning(auth),
        label: "auth",
      });

      const api = this._spawn("api", ["--env-file-if-exists=../.env", "--import", "tsx", "src/server.ts"], backendDir, baseBackendEnv);
      await waitForHttp(`${this.config.apiBaseUrl}/health`, {
        timeoutMs: 30_000,
        isAlive: () => isRunning(api),
        label: "api",
      });

      const worker = this._spawn("worker", ["--env-file-if-exists=../.env", "--import", "tsx", "src/worker.ts"], backendDir, workerEnv);
      await this._waitForLog("worker", worker, /"msg":"Worker started"/, 30_000);

      const web = this._spawn("web", ["dev.mjs"], frontendDir, webEnv);
      await waitForHttp(`${this.config.webBaseUrl}/login`, {
        timeoutMs: 90_000,
        isAlive: () => isRunning(web),
        label: "web",
      });

      // Confirm all four processes are still alive before handing off to Playwright.
      for (const entry of this.children) {
        if (!isRunning(entry.child)) {
          throw new Error(`${entry.name} died during startup (exit ${entry.child.exitCode}).`);
        }
      }
      return {
        redisDb: this.redisDb,
        pids: Object.fromEntries(this.children.map((entry) => [entry.name, entry.pid])),
      };
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  assertAlive() {
    for (const entry of this.children) {
      if (!isRunning(entry.child)) {
        throw new Error(`Child process ${entry.name} (PID ${entry.pid}) exited unexpectedly with code ${entry.child.exitCode}.`);
      }
    }
  }

  stop() {
    if (this._stopPromise) return this._stopPromise;
    this._stopPromise = this._doStop();
    return this._stopPromise;
  }

  async _doStop() {
    // Tear down in reverse startup order; only kill PIDs this instance spawned.
    for (const entry of [...this.children].reverse()) {
      await killProcessTree(entry.child);
    }
    let redisCleaned = false;
    let cleanupError = null;
    if (this.redisDb !== null) {
      try {
        await releaseRedisDb(this.config.redisUrl, this.redisDb, this.runId);
        redisCleaned = true;
      } catch (error) {
        cleanupError = error instanceof Error ? error.message : String(error);
      }
    }
    // Brief check that our lane's ports are actually released.
    const deadline = Date.now() + 5_000;
    let portsReleased = false;
    while (Date.now() < deadline) {
      const checks = await Promise.all([
        checkPortFree(this.config.webPort),
        checkPortFree(this.config.apiPort),
        checkPortFree(this.config.authPort),
      ]);
      if (checks.every(Boolean)) {
        portsReleased = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return { redisCleaned, portsReleased, ...(cleanupError ? { cleanupError } : {}) };
  }
}
