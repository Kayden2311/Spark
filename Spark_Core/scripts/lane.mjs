// Gives a git worktree its own ports and dependencies, so several people or agents can run Spark on one computer.
// Run inside the worktree, from Spark_Core: node scripts/lane.mjs <1-9>. The main checkout keeps ports 3000, 4000 and 4100.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const core = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => execFileSync("git", args, { cwd: core, encoding: "utf8" }).trim();
const stop = (message) => {
  console.error(message);
  process.exit(1);
};

const lane = Number(process.argv[2]);
if (!Number.isInteger(lane) || lane < 1 || lane > 9) stop("Give the lane a number from 1 to 9: node scripts/lane.mjs 1");
const main = dirname(resolve(core, git("rev-parse", "--git-common-dir")));
if (main === resolve(git("rev-parse", "--show-toplevel"))) stop("This is the main checkout. Create a worktree first: git worktree add ../Spark-lane-1 -b <branch> origin/main");

const [web, api, auth] = [3000, 4000, 4100].map((port) => port + lane * 10);
for (const line of git("worktree", "list", "--porcelain").split("\n")) {
  const env = line.startsWith("worktree ") && join(resolve(line.slice(9)), "Spark_Core/.env");
  if (env && env !== join(core, ".env") && existsSync(env) && readFileSync(env, "utf8").includes(`\nPORT=${api}\n`)) stop(`Lane ${lane} is taken by ${dirname(env)}`);
}

/** Writes `file` from the main checkout's copy, or the example, with these values replaced. */
function writeEnv(file, example, values) {
  const own = join(main, "Spark_Core", file);
  let text = readFileSync(existsSync(own) ? own : join(core, example), "utf8").replaceAll("\r\n", "\n");
  for (const [name, value] of Object.entries(values)) {
    const line = new RegExp(`^${name}=.*$`, "m");
    text = line.test(text) ? text.replace(line, `${name}=${value}`) : `${text.trimEnd()}\n${name}=${value}\n`;
  }
  writeFileSync(join(core, file), text);
}
writeEnv(".env", ".env.example", {
  PORT: api,
  AUTH_PORT: auth,
  AUTH_SERVICE_URL: `http://127.0.0.1:${auth}`,
  APP_BASE_URL: `http://localhost:${web}`,
  CORS_ORIGINS: `http://127.0.0.1:${web},http://localhost:${web}`,
});
writeEnv("frontend/.env.local", "frontend/.env.example", { SPARK_API_ORIGIN: `http://127.0.0.1:${api}`, PORT: web });

execFileSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: core, stdio: "inherit", shell: process.platform === "win32" });
console.log(`Lane ${lane}: web ${web}, API ${api}, auth ${auth}. The dev database, Redis and Mailpit are shared with the main checkout.`);
