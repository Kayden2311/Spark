import { randomBytes } from "node:crypto";
import { chromium } from "playwright";

import { findBrowserExecutable, loadLaneConfig, parseArgs, resolveEvidenceDir } from "./env.mjs";
import { EvidenceRecorder } from "./evidence.mjs";
import { runJourneys } from "./journeys.mjs";
import { runPreflight } from "./preflight.mjs";
import { SparkRuntime } from "./runtime.mjs";

const startedAt = new Date().toISOString();
const startMs = Date.now();
const runId = `${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${randomBytes(3).toString("hex")}`;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const config = loadLaneConfig(opts.lane);

  if (opts.doctor) {
    const report = await runPreflight(config, opts);
    console.log(JSON.stringify({ ok: true, mode: "doctor", lane: config.lane, ...report }, null, 2));
    return;
  }

  const evidenceDir = resolveEvidenceDir(opts.evidenceDir, runId);
  const browserPath = findBrowserExecutable(opts.browserPath);
  const preflight = await runPreflight(config, opts);

  const recorder = new EvidenceRecorder(evidenceDir, {
    runId,
    commit: preflight.git.commit,
    shortCommit: preflight.git.shortCommit,
    dirty: preflight.git.dirty,
    lane: config.lane,
    browserPath,
    startedAt,
    journeyFilter: opts.journey,
  });

  const runtime = new SparkRuntime(config, runId);
  let browser = null;
  let cleaning = false;
  let runError = null;
  let cleanupReport = null;

  const emergencyStop = async (signal) => {
    if (cleaning) return;
    cleaning = true;
    console.error(`verify-spark interrupted by ${signal}; stopping child processes and cleaning Redis DB.`);
    if (browser) await browser.close().catch(() => undefined);
    await runtime.stop().catch(() => undefined);
    process.exit(130);
  };
  process.once("SIGINT", () => void emergencyStop("SIGINT"));
  process.once("SIGTERM", () => void emergencyStop("SIGTERM"));

  try {
    const launched = await runtime.start();
    recorder.meta.redisDb = launched.redisDb;
    recorder.meta.pids = launched.pids;
    browser = await chromium.launch({
      executablePath: browserPath,
      headless: !opts.headed,
    });
    await runJourneys({
      browser,
      config,
      opts,
      recorder,
      runId,
      getServiceErrorLogs: () => runtime.getErrorLogs(),
    });
    runtime.assertAlive();
  } catch (error) {
    runError = error;
    recorder.recordServiceErrorLogs(null, runtime.getErrorLogs());
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    if (!cleaning) {
      cleaning = true;
      cleanupReport = await runtime.stop();
    }
  }

  const hasFailure =
    Boolean(runError) ||
    recorder.journeys.some((j) => j.status !== "pass" || j.pageErrors.length > 0 || j.apiEvents.some((e) => e.status >= 500));
  if (hasFailure) {
    recorder.recordServiceErrorLogs(null, runtime.getErrorLogs());
  }

  const summary = recorder.writeSummary({
    durationMs: Date.now() - startMs,
    cleanup: cleanupReport,
    ...(runError ? { fatalError: runError instanceof Error ? runError.message : String(runError) } : {}),
  });

  console.log(`verify-spark run ${runId} (${summary.shortCommit}${summary.dirty ? " dirty" : ""}) lane ${config.lane}`);
  for (const j of summary.journeys) {
    console.log(`  [${j.status.toUpperCase()}] ${j.id} ${j.name} (${j.durationMs}ms)${j.error ? ` — ${j.error}` : ""}`);
  }
  console.log(`Evidence: ${summary.evidenceDir}`);
  if (cleanupReport) {
    console.log(`Cleanup: redisCleaned=${cleanupReport.redisCleaned} portsReleased=${cleanupReport.portsReleased}`);
    if (cleanupReport.cleanupError) console.error(`Cleanup error: ${cleanupReport.cleanupError}`);
  }

  if (runError || !summary.passed) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`verify-spark failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
