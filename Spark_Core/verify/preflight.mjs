import path from "node:path";

import { assertLocalUrl, backendDir, checkPortFree, getGitState, requireFromBackend } from "./env.mjs";

const { Redis } = requireFromBackend("ioredis");
const pg = requireFromBackend("pg");
const { readMigrationFiles } = requireFromBackend("drizzle-orm/migrator");

function readDiskMigrations() {
  const folder = path.join(backendDir, "drizzle");
  const migrations = readMigrationFiles({ migrationsFolder: folder });
  for (let i = 1; i < migrations.length; i += 1) {
    if (migrations[i].folderMillis <= migrations[i - 1].folderMillis) {
      throw new Error(`Disk migration ${i} timestamp is not newer than migration ${i - 1}`);
    }
  }
  return migrations;
}

async function checkDatabase(config, staffEmail) {
  assertLocalUrl(config.migrationDatabaseUrl, "database migration check");
  const disk = readDiskMigrations();
  const client = new pg.Client({ connectionString: config.migrationDatabaseUrl, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL ROLE spark_owner");
    const journal = await client.query("SELECT to_regclass('spark_migrations.__drizzle_migrations') AS table_name");
    if (!journal.rows[0]?.table_name) {
      throw new Error("Database has no spark_migrations.__drizzle_migrations table. Run migrations manually first.");
    }
    const applied = await client.query(
      "SELECT hash, created_at FROM spark_migrations.__drizzle_migrations ORDER BY created_at, id",
    );
    if (applied.rows.length !== disk.length) {
      throw new Error(
        `Database has ${applied.rows.length} applied migrations, expected ${disk.length} from disk. verify-spark never migrates automatically.`,
      );
    }
    for (let i = 0; i < disk.length; i += 1) {
      const row = applied.rows[i];
      const file = disk[i];
      if (row.hash !== file.hash || Number(row.created_at) !== file.folderMillis) {
        throw new Error(`Migration mismatch at index ${i} (${file.name}). verify-spark never migrates automatically.`);
      }
    }
    const staff = await client.query(
      `SELECT u.status, e.verified_at, array_agg(r.role) AS roles
         FROM spark.user_emails e
         JOIN spark.users u ON u.id = e.user_id
         JOIN spark.platform_role_assignments r ON r.user_id = u.id AND r.revoked_at IS NULL
        WHERE e.normalized_email = $1 AND e.is_primary = true
        GROUP BY u.status, e.verified_at`,
      [staffEmail.trim().toLowerCase()],
    );
    const staffRow = staff.rows[0];
    if (!staffRow) {
      throw new Error(`Seeded staff account ${staffEmail} was not found with active platform roles. Run db:seed manually first.`);
    }
    if (staffRow.status !== "active" || !staffRow.verified_at) {
      throw new Error(`Seeded staff account ${staffEmail} is not active and verified.`);
    }
    const roles = new Set(staffRow.roles);
    if (!roles.has("content_moderator") && !roles.has("platform_admin") && !roles.has("super_admin")) {
      throw new Error(`Staff account ${staffEmail} lacks content moderation permissions.`);
    }
    if (!roles.has("platform_admin") && !roles.has("super_admin")) {
      throw new Error(`Staff account ${staffEmail} lacks audit log permissions (platform_admin or super_admin).`);
    }
    await client.query("COMMIT");
    return { migrations: applied.rows.length, staffRoles: [...roles].sort() };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function checkRedis(config) {
  const url = assertLocalUrl(config.redisUrl, "Redis check");
  const client = new Redis(url.toString(), {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
  });
  try {
    await client.connect();
    const pong = await client.ping();
    if (pong !== "PONG") throw new Error(`Unexpected Redis PING response: ${pong}`);
    const databases = await client.config("GET", "databases").catch(() => ["databases", "16"]);
    const count = Number(databases[1] ?? 16);
    if (count < 2) throw new Error(`Redis only has ${count} database(s); verify-spark needs a dedicated DB in 1..${count - 1}.`);
    const freeDbs = [];
    for (let db = 1; db < count; db += 1) {
      try {
        await client.select(db);
      } catch (error) {
        if (/out of range/i.test(error instanceof Error ? error.message : String(error))) break;
        throw error;
      }
      const size = await client.dbsize();
      if (size === 0) freeDbs.push(db);
    }
    if (freeDbs.length === 0) {
      throw new Error(`No empty Redis database found in 1..${count - 1}. Refusing to touch DB 0 or any occupied DB.`);
    }
    return { databaseCount: count, freeDbs };
  } finally {
    client.disconnect();
  }
}

async function checkMailpit(config) {
  assertLocalUrl(config.mailpitUrl, "Mailpit check");
  const response = await fetch(`${config.mailpitUrl}/api/v1/messages?limit=1`, { signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error(`Mailpit returned HTTP ${response.status} at ${config.mailpitUrl}`);
  const data = await response.json();
  return { totalMessages: data.total ?? 0 };
}

async function checkHealth(url, label) {
  const response = await fetch(url, { signal: AbortSignal.timeout(5_000), redirect: "manual" });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${label} answered HTTP ${response.status} at ${url}`);
  }
  return response.status;
}

export async function runPreflight(config, opts) {
  assertLocalUrl(config.databaseUrl, "API database");
  assertLocalUrl(config.authDatabaseUrl, "auth database");
  assertLocalUrl(config.workerDatabaseUrl, "worker database");
  assertLocalUrl(config.migrationDatabaseUrl, "migration database");
  assertLocalUrl(config.smtpUrl, "SMTP");
  assertLocalUrl(config.redisUrl, "Redis");
  assertLocalUrl(config.mailpitUrl, "Mailpit");

  const git = getGitState();
  if (opts.expectCommit && !git.commit.toLowerCase().startsWith(opts.expectCommit.toLowerCase())) {
    throw new Error(`Commit mismatch: HEAD is ${git.commit}, expected ${opts.expectCommit}.`);
  }

  const ports = [
    { name: "web", port: config.webPort, url: `${config.webBaseUrl}/login` },
    { name: "api", port: config.apiPort, url: `${config.apiBaseUrl}/health` },
    { name: "auth", port: config.authPort, url: `${config.authBaseUrl}/health` },
  ];

  const portReport = {};
  for (const service of ports) {
    const free = await checkPortFree(service.port);
    if (opts.doctor && opts.expectRunning) {
      if (free) throw new Error(`${service.name} is not listening on port ${service.port} (lane ${config.lane}).`);
      portReport[service.name] = { port: service.port, status: await checkHealth(service.url, service.name) };
    } else if (!free) {
      throw new Error(
        `Port ${service.port} (${service.name}, lane ${config.lane}) is already in use. Stop the other instance or pick a different lane. verify-spark will not kill or double-drive a process it did not start.`,
      );
    } else {
      portReport[service.name] = { port: service.port, free: true };
    }
  }

  const [db, redis, mailpit] = await Promise.all([
    checkDatabase(config, opts.staffEmail),
    checkRedis(config),
    checkMailpit(config),
  ]);

  return { git, ports: portReport, db, redis, mailpit };
}
