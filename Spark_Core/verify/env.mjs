import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const verifyDir = path.dirname(fileURLToPath(import.meta.url));
export const coreDir = realpathSync.native(path.resolve(verifyDir, ".."));
export const repoRoot = realpathSync.native(path.resolve(coreDir, ".."));
export const backendDir = path.join(coreDir, "backend");
export const frontendDir = path.join(coreDir, "frontend");
export const requireFromBackend = createRequire(path.join(backendDir, "package.json"));

export function parseArgs(argv) {
  const opts = {
    lane: null,
    doctor: false,
    expectRunning: false,
    expectCommit: null,
    evidenceDir: null,
    journey: "all",
    headed: false,
    browserPath: process.env.VERIFY_BROWSER_PATH || null,
    staffEmail: process.env.VERIFY_STAFF_EMAIL || "admin@spark.app",
    staffPassword: process.env.VERIFY_STAFF_PASSWORD || "AdminPassword123!",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[i];
    };
    if (arg === "--") continue;
    else if (arg === "--lane") opts.lane = Number(next());
    else if (arg === "--doctor") opts.doctor = true;
    else if (arg === "--expect-running") opts.expectRunning = true;
    else if (arg === "--expect-commit") opts.expectCommit = next().trim();
    else if (arg === "--evidence-dir") opts.evidenceDir = path.resolve(next());
    else if (arg === "--journey") opts.journey = next().trim();
    else if (arg === "--headed") opts.headed = true;
    else if (arg === "--browser") opts.browserPath = next().trim();
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: pnpm verify --lane <1-8> [--doctor [--expect-running]] [--journey <all|1|2|3|4|5>] [--expect-commit <sha>] [--evidence-dir <abs-path-outside-repo>] [--headed] [--browser <path>]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (opts.expectRunning && !opts.doctor) {
    throw new Error("--expect-running can only be used together with --doctor");
  }
  // Lane 9 would put auth on port 4190 (sieve), which Node fetch rejects as a bad port.
  if (!Number.isInteger(opts.lane) || opts.lane < 1 || opts.lane > 8) {
    throw new Error("Pass a lane from 1 to 8: pnpm verify --lane 3");
  }
  if (!["all", "1", "2", "3", "4", "5"].includes(opts.journey)) {
    throw new Error(`Invalid --journey value: ${opts.journey} (use all, 1, 2, 3, 4, or 5)`);
  }
  if (opts.expectCommit && !/^[0-9a-f]{7,40}$/i.test(opts.expectCommit)) {
    throw new Error(`Invalid --expect-commit SHA: ${opts.expectCommit}`);
  }
  return opts;
}

export function loadLaneConfig(lane) {
  const envPath = path.join(coreDir, ".env");
  const webEnvPath = path.join(frontendDir, ".env.local");
  const env = existsSync(envPath) ? parseEnv(readFileSync(envPath, "utf8")) : {};
  const webEnv = existsSync(webEnvPath) ? parseEnv(readFileSync(webEnvPath, "utf8")) : {};

  const webPort = 3000 + lane * 10;
  const apiPort = 4000 + lane * 10;
  const authPort = 4100 + lane * 10;

  if (env.PORT && Number(env.PORT) !== apiPort) {
    throw new Error(
      `Spark_Core/.env sets PORT=${env.PORT}, expected ${apiPort} for lane ${lane}. Run: node scripts/lane.mjs ${lane}`,
    );
  }
  if (env.AUTH_PORT && Number(env.AUTH_PORT) !== authPort) {
    throw new Error(
      `Spark_Core/.env sets AUTH_PORT=${env.AUTH_PORT}, expected ${authPort} for lane ${lane}. Run: node scripts/lane.mjs ${lane}`,
    );
  }
  if (webEnv.PORT && Number(webEnv.PORT) !== webPort) {
    throw new Error(
      `Spark_Core/frontend/.env.local sets PORT=${webEnv.PORT}, expected ${webPort} for lane ${lane}. Run: node scripts/lane.mjs ${lane}`,
    );
  }

  const smtpUrl = env.SMTP_URL || "smtp://127.0.0.1:1025";
  const mailpitUrl = (process.env.VERIFY_MAILPIT_URL || env.MAILPIT_URL || "http://127.0.0.1:8025").replace(/\/+$/u, "");
  const redisUrl = env.REDIS_URL || `redis://127.0.0.1:${env.SPARK_REDIS_PORT || 6379}`;
  const databaseUrl = env.DATABASE_URL || "postgresql://spark_app:spark_app_local_only@127.0.0.1:5432/spark";
  const authDatabaseUrl = env.AUTH_DATABASE_URL || "postgresql://spark_auth:spark_auth_local_only@127.0.0.1:5432/spark";
  const migrationDatabaseUrl = env.MIGRATION_DATABASE_URL || "postgresql://spark_migrator:spark_migrate_local_only@127.0.0.1:5432/spark";
  const workerDatabaseUrl = env.WORKER_DATABASE_URL || "postgresql://spark_worker:spark_worker_local_only@127.0.0.1:5432/spark";

  return {
    lane,
    webPort,
    apiPort,
    authPort,
    webBaseUrl: `http://localhost:${webPort}`,
    apiBaseUrl: `http://127.0.0.1:${apiPort}`,
    authBaseUrl: `http://127.0.0.1:${authPort}`,
    mailpitUrl,
    smtpUrl,
    redisUrl,
    databaseUrl,
    authDatabaseUrl,
    migrationDatabaseUrl,
    workerDatabaseUrl,
    env,
    webEnv,
  };
}

export function assertLocalUrl(raw, label) {
  const url = new URL(raw);
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)) {
    throw new Error(`Refusing to run ${label} against non-local host: ${url.hostname}`);
  }
  return url;
}

export function getGitState() {
  const commit = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const shortCommit = commit.slice(0, 7);
  const status = execFileSync("git", ["-C", repoRoot, "status", "--porcelain"], { encoding: "utf8" }).trim();
  return { commit, shortCommit, dirty: status.length > 0 };
}

function realpathWithMissingTail(targetPath) {
  let current = path.resolve(targetPath);
  const tail = [];
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    tail.unshift(path.basename(current));
    current = parent;
  }
  const realBase = existsSync(current) ? realpathSync.native(current) : current;
  return tail.length > 0 ? path.join(realBase, ...tail) : realBase;
}

export function resolveEvidenceDir(requested, runId) {
  const dir = requested ? path.resolve(requested) : path.join(os.tmpdir(), "spark-verify", runId);
  const realDir = realpathWithMissingTail(dir);
  const normalizedRoot = path.resolve(repoRoot).toLowerCase() + path.sep;
  const normalizedDir = path.resolve(realDir).toLowerCase() + path.sep;
  if (normalizedDir === normalizedRoot || normalizedDir.startsWith(normalizedRoot)) {
    throw new Error(`Evidence directory must be outside the repository (${repoRoot}): ${dir}`);
  }
  return realDir;
}

export function findBrowserExecutable(override) {
  if (override) {
    if (!existsSync(override)) throw new Error(`Browser executable not found: ${override}`);
    return override;
  }
  const candidates = process.platform === "win32"
    ? [
        path.join(process.env.ProgramFiles || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
        path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
        path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
        path.join(process.env.ProgramFiles || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
      ]
    : process.platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ]
      : [
          "/usr/bin/google-chrome",
          "/usr/bin/chromium",
          "/usr/bin/chromium-browser",
          "/usr/bin/microsoft-edge",
        ];
  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!found) {
    throw new Error("No installed Chrome or Edge found. Install Chrome/Edge or pass --browser <path>. verify-spark never downloads browsers.");
  }
  return found;
}

function checkHostPortFree(port, host) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (free) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(free);
    };
    socket.setTimeout(500);
    socket.once("connect", () => finish(false));
    socket.once("timeout", () => finish(true));
    socket.once("error", () => finish(true));
    socket.connect(port, host);
  });
}

export async function checkPortFree(port) {
  const [v4Free, v6Free] = await Promise.all([
    checkHostPortFree(port, "127.0.0.1"),
    checkHostPortFree(port, "::1"),
  ]);
  return v4Free && v6Free;
}

export async function waitForHttp(url, { timeoutMs = 45_000, intervalMs = 300, isAlive = () => true, label = url } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "no response";
  while (Date.now() < deadline) {
    if (!isAlive()) {
      throw new Error(`${label} exited before becoming ready`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5_000), redirect: "manual" });
      if (response.status >= 200 && response.status < 300) return response.status;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`${label} did not become ready within ${timeoutMs}ms (${lastError})`);
}
