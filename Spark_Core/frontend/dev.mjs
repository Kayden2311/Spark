// `next dev` opens its port before it reads .env.local, so PORT has to be in the environment before it starts.
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const port = existsSync(".env.local") && parseEnv(readFileSync(".env.local", "utf8")).PORT;
if (port) process.env.PORT ??= port;
process.argv.splice(2, 0, "dev");
await import("next/dist/bin/next");
