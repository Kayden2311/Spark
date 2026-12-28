import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const SENSITIVE_KEY = /(password|token|secret|cookie|authorization|api_?key|csrf|hash)/i;
const SENSITIVE_QUERY_KEY = /(password|token|secret|cookie|authorization|api_?key|csrf|hash|^code$)/i;
const HEX_TOKEN = /(?<![0-9a-f])[0-9a-f]{40,}(?![0-9a-f])/gi;
const URI_CREDENTIALS = /((?:https?|postgres(?:ql)?|redis|smtp):\/\/[^:/@\s]+:)[^\s/?#]+(@)/gi;
const ENCODED_QUERY_SECRET = /((?:%3f|%26|%23)(?:[a-z0-9_.-]*(?:password|passwd|token|secret|cookie|authorization|api_?key|csrf|hash)|code)%3d)(?:(?!%26|%23|[&\s"'<>),;\]}]).)+/gi;
const JSON_SECRET_PAIR = /("(?:[^"\\]*(?:password|passwd|token|secret|cookie|authorization|api_?key|csrf|hash)[^"\\]*)"\s*:\s*)"(?:\\.|[^"\\])*"/gi;
const OBJECT_SECRET_QUOTED = /((?:^|[\s{,(])['"]?(?:[a-z0-9_.-]*(?:password|passwd|token|secret|cookie|authorization|api_?key|csrf|hash))['"]?\s*:\s*)(['"])(?:\\.|(?!\2).)*\2/gi;
const HEADER_SECRET = /(\b(?:authorization|cookie|set-cookie|x-api-key|x-csrf-token)\s*:\s*)[^\r\n]+/gi;
const OBJECT_SECRET_UNQUOTED = /((?:^|[\s{,(])(?:[a-z0-9_.-]*(?:password|passwd|token|secret|cookie|authorization|api_?key|csrf|hash))\s*:\s*)(?!['"\[])([^\s,}\])]+)/gi;
const ASSIGN_SECRET = /((?:^|[^a-z0-9_])(?:[a-z0-9_.-]*(?:password|passwd|token|secret|cookie|authorization|api_?key|csrf|hash)|code)=)(?:(["'])(?:\\.|(?!\2).)*\2|[^&\s"'<>),;\]]+)/gi;

function redactText(value) {
  return value
    .replace(URI_CREDENTIALS, "$1[redacted]$2")
    .replace(ENCODED_QUERY_SECRET, "$1[redacted]")
    .replace(JSON_SECRET_PAIR, '$1"[redacted]"')
    .replace(OBJECT_SECRET_QUOTED, "$1$2[redacted]$2")
    .replace(HEADER_SECRET, "$1[redacted]")
    .replace(OBJECT_SECRET_UNQUOTED, "$1[redacted]")
    .replace(/(#token=)[^&\s"'<>),;\]]+/gi, "$1[redacted]")
    .replace(ASSIGN_SECRET, (_match, prefix, quote) => `${prefix}${quote ?? ""}[redacted]${quote ?? ""}`)
    .replace(/((?:Bearer|Basic)\s+)[^\s"'<>),;\]]+/gi, "$1[redacted]")
    .replace(HEX_TOKEN, "[redacted]");
}

export function redactLogLine(line) {
  const raw = String(line);
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      return JSON.stringify(redactValue(JSON.parse(trimmed)));
    } catch {
      // Fall through to text redaction for non-JSON lines that happen to start/end with braces.
    }
  }
  return redactText(raw);
}

export function redactUrl(raw) {
  try {
    const url = new URL(raw);
    url.hash = url.hash ? "#[redacted]" : "";
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEY.test(key)) url.searchParams.set(key, "[redacted]");
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return redactText(raw.replace(/#.*$/u, "#[redacted]"));
  }
}

export function redactValue(value, depth = 0) {
  if (depth > 6) return "[truncated]";
  if (typeof value === "string") {
    return redactText(value);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactValue(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : redactValue(entry, depth + 1);
    }
    return out;
  }
  return value;
}

export class EvidenceRecorder {
  constructor(evidenceDir, meta) {
    this.dir = evidenceDir;
    this.screenshotsDir = path.join(evidenceDir, "screenshots");
    mkdirSync(this.screenshotsDir, { recursive: true });
    this.meta = meta;
    this.journeys = [];
    this._pending = new Set();
  }

  startJourney(id, name, stories) {
    const record = {
      id,
      name,
      stories,
      status: "running",
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      durationMs: 0,
      steps: [],
      screenshots: [],
      apiEvents: [],
      consoleErrors: [],
      pageErrors: [],
      _startMs: Date.now(),
    };
    this.journeys.push(record);
    return record;
  }

  async flushPending(timeoutMs = 3_000) {
    if (this._pending.size === 0) return;
    let timer;
    await Promise.race([
      Promise.allSettled([...this._pending]),
      new Promise((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    clearTimeout(timer);
  }

  finishJourney(record, status, error = null) {
    record.status = status;
    record.error = error ? redactValue(error instanceof Error ? error.message : String(error)) : null;
    record.finishedAt = new Date().toISOString();
    record.durationMs = Date.now() - record._startMs;
    delete record._startMs;
  }

  attachPage(record, page, actor) {
    const onConsole = (msg) => {
      if (msg.type() !== "error") return;
      record.consoleErrors.push({
        actor,
        at: new Date().toISOString(),
        text: redactValue(msg.text()),
      });
    };
    const onPageError = (err) => {
      record.pageErrors.push({
        actor,
        at: new Date().toISOString(),
        message: redactValue(err.message),
      });
    };
    const onResponse = (response) => {
      const url = response.url();
      if (!url.includes("/api/v1/")) return;
      const status = response.status();
      const method = response.request().method();
      const contentType = response.headers()["content-type"] || "";
      const shouldReadBody = method !== "OPTIONS" && status !== 204 && !(status >= 300 && status < 400) && contentType.includes("json");
      const task = (async () => {
        let body = null;
        if (shouldReadBody) {
          let timer;
          try {
            body = redactValue(
              await Promise.race([
                response.json(),
                new Promise((_resolve, reject) => {
                  timer = setTimeout(() => reject(new Error("body timeout")), 2_000);
                }),
              ]),
            );
          } catch {
            body = null;
          } finally {
            clearTimeout(timer);
          }
        }
        record.apiEvents.push({
          actor,
          at: new Date().toISOString(),
          method,
          url: redactUrl(url),
          status,
          body,
        });
      })();
      this._pending.add(task);
      task.finally(() => this._pending.delete(task));
    };
    page.on("console", onConsole);
    page.on("pageerror", onPageError);
    page.on("response", onResponse);
    return () => {
      page.off("console", onConsole);
      page.off("pageerror", onPageError);
      page.off("response", onResponse);
    };
  }

  async shot(record, page, name) {
    const safeName = name.replace(/[^a-z0-9._-]+/gi, "-");
    const filename = `${record.id}-${safeName}.png`;
    const filePath = path.join(this.screenshotsDir, filename);
    await page.screenshot({ path: filePath, fullPage: true, timeout: 15_000 });
    record.screenshots.push(`screenshots/${filename}`);
    return filePath;
  }

  step(record, label, detail = null) {
    record.steps.push({
      label,
      at: new Date().toISOString(),
      ...(detail ? { detail: redactValue(detail) } : {}),
    });
  }

  recordServiceErrorLogs(record, rawLogsByService) {
    const redacted = {};
    const logsDir = path.join(this.dir, "logs");
    mkdirSync(logsDir, { recursive: true });
    for (const [service, entries] of Object.entries(rawLogsByService || {})) {
      const safeService = service.replace(/[^a-z0-9_-]+/gi, "-");
      const safeEntries = (Array.isArray(entries) ? entries : []).map((entry) => ({
        at: entry.at,
        stream: entry.stream,
        text: redactLogLine(entry.text),
      }));
      redacted[safeService] = safeEntries;
      const fileLines = safeEntries.map((entry) => `${entry.at} [${entry.stream}] ${entry.text}`);
      const filename = record ? `${record.id}-${safeService}-errors.log` : `${safeService}-errors.log`;
      writeFileSync(path.join(logsDir, filename), fileLines.length > 0 ? `${fileLines.join("\n")}\n` : "", "utf8");
    }
    if (record) {
      record.serviceErrorLogs = redacted;
    } else {
      this.serviceErrorLogs = redacted;
    }
    return redacted;
  }

  writeSummary(extra = {}) {
    const cleanup = extra.cleanup;
    const cleanupFailed = Boolean(
      cleanup && (
        cleanup.cleanupError ||
        cleanup.portsReleased === false ||
        ((extra.redisDb ?? this.meta.redisDb) != null && cleanup.redisCleaned === false)
      ),
    );
    const hasPageErrors = this.journeys.some((j) => j.pageErrors.length > 0);
    const hasServerErrors = this.journeys.some((j) => j.apiEvents.some((e) => e.status >= 500));
    const passed =
      this.journeys.length > 0 &&
      this.journeys.every((j) => j.status === "pass") &&
      !extra.fatalError &&
      !cleanupFailed &&
      !hasPageErrors &&
      !hasServerErrors;
    const summary = {
      ...this.meta,
      ...extra,
      ...(this.serviceErrorLogs ? { serviceErrorLogs: this.serviceErrorLogs } : {}),
      evidenceDir: this.dir,
      passed,
      finishedAt: new Date().toISOString(),
      journeys: this.journeys,
    };
    const serialized = JSON.stringify(summary, null, 2);
    writeFileSync(path.join(this.dir, "summary.json"), serialized, "utf8");
    return summary;
  }
}
