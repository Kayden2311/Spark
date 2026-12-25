import type { Redis } from "ioredis";

/**
 * In-memory Redis with only the commands the OAuth stores use (set with EX, get, getdel, del, multi with incr and expire NX). TTLs are
 * recorded, not enforced. With `limiter` it also answers the @fastify/rate-limit Lua command, counting hits per key.
 */
export function fakeRedis(options: { limiter?: boolean; failGetdel?: boolean } = {}) {
  const data = new Map<string, { value: string; ttl: number }>();
  const counters = new Map<string, number>();
  const failures = { getdel: options.failGetdel === true };
  const redis: Record<string, unknown> = {
    set: async (key: string, value: string, _mode: string, ttl: number) => {
      data.set(key, { value, ttl });
      return "OK";
    },
    get: async (key: string) => data.get(key)?.value ?? null,
    getdel: async (key: string) => {
      if (failures.getdel) throw new Error("redis down");
      const entry = data.get(key);
      data.delete(key);
      return entry?.value ?? null;
    },
    del: async (key: string) => (data.delete(key) ? 1 : 0),
    // MULTI with INCR and EXPIRE ... NX, the only transaction the OAuth stores use.
    multi: () => {
      const steps: Array<() => number> = [];
      const chain = {
        incr: (key: string) => {
          steps.push(() => {
            const next = Number(data.get(key)?.value ?? 0) + 1;
            data.set(key, { value: String(next), ttl: data.get(key)?.ttl ?? 0 });
            return next;
          });
          return chain;
        },
        expire: (key: string, ttl: number) => {
          steps.push(() => {
            const entry = data.get(key);
            if (!entry || entry.ttl > 0) return 0;
            entry.ttl = ttl;
            return 1;
          });
          return chain;
        },
        exec: async () => steps.map((step) => [null, step()]),
      };
      return chain;
    },
  };
  if (options.limiter) {
    redis.defineCommand = (name: string) => {
      redis[name] =
        name === "rateLimit"
          ? (key: string, timeWindow: number, _max: number, _continue: boolean, _backoff: boolean, callback: (error: Error | null, result?: number[]) => void) => {
              const count = (counters.get(key) ?? 0) + 1;
              counters.set(key, count);
              callback(null, [count, timeWindow]);
            }
          : (_key: string, callback: (error: null, result: number[]) => void) => callback(null, [0, 0]);
    };
  }
  return { redis: redis as unknown as Redis, data, counters, failGetdel: (on: boolean) => { failures.getdel = on; } };
}
