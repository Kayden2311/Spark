import { vi } from "vitest";

export type Handler = (body: unknown, init?: RequestInit) => Response;
export interface Call {
  key: string;
  body: unknown;
  headers: Record<string, string>;
}

export const json = (payload: unknown, status = 200, headers: Record<string, string> = {}): Handler => () =>
  new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json", ...headers } });

export const empty = (status = 204): Handler => () => new Response(null, { status });

/** Stubs fetch with exact `METHOD /path` routes and records each request (method, body and lower-cased headers). */
export function mockApi(routes: Record<string, Handler>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([name, value]) => [name.toLowerCase(), value]));
    calls.push({ key, body, headers });
    const handler = routes[key];
    return handler ? handler(body, init) : new Response(JSON.stringify({ code: "not_found" }), { status: 404 });
  }));
  return calls;
}

export const TOKEN = "cd".repeat(32);
