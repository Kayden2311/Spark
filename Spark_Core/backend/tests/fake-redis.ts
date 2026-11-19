import type { Redis } from "ioredis";

/** In-memory Redis with only the commands the OAuth stores use (set with EX, get, getdel). TTLs are recorded, not enforced. */
export function fakeRedis() {
  const data = new Map<string, { value: string; ttl: number }>();
  const redis = {
    set: async (key: string, value: string, _mode: string, ttl: number) => {
      data.set(key, { value, ttl });
      return "OK";
    },
    get: async (key: string) => data.get(key)?.value ?? null,
    getdel: async (key: string) => {
      const entry = data.get(key);
      data.delete(key);
      return entry?.value ?? null;
    },
  };
  return { redis: redis as unknown as Redis, data };
}
