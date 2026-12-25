// `next dev` opens its port before it reads .env.local, so PORT has to be in the environment before it starts.
import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
process.argv.push("dev");
await import("next/dist/bin/next");
