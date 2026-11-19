import type { FastifyReply, FastifyRequest } from "fastify";

import { SESSION_COOKIE } from "../infrastructure/database/session.js";
import { OAUTH_BASE, OAUTH_COOKIE_MAX_AGE_SECONDS } from "./oauth-routes-table.js";

export function problem(request: FastifyRequest, reply: FastifyReply, status: number, title: string, code: string, detail: string) {
  return reply.code(status).type("application/problem+json").send({
    type: "about:blank",
    title,
    status,
    code,
    detail,
    instance: request.url,
    requestId: request.id,
  });
}

/** 403 for a signed-in user whose primary email is not confirmed yet; sent before any other authorization check. */
export function emailUnverified(request: FastifyRequest, reply: FastifyReply) {
  return problem(request, reply, 403, "Forbidden", "email_unverified", "Confirm your email address to continue.");
}

function cookieFlags(value: string, maxAgeSeconds: number, expired: boolean): string {
  const flags = [`${SESSION_COOKIE}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`];
  if (expired) flags.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  if (process.env.NODE_ENV === "production") flags.push("Secure");
  return flags.join("; ");
}

export function setSessionCookie(reply: FastifyReply, token: string, maxAgeSeconds: number): void {
  reply.header("Set-Cookie", cookieFlags(encodeURIComponent(token), maxAgeSeconds, false));
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.header("Set-Cookie", cookieFlags("", 0, true));
}

function oauthCookie(name: string, value: string, maxAgeSeconds: number): string {
  const flags = [`${name}=${value}`, `Path=${OAUTH_BASE}`, "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`];
  if (maxAgeSeconds === 0) flags.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  if (process.env.NODE_ENV === "production") flags.push("Secure");
  return flags.join("; ");
}

/** A short-lived OAuth flow cookie (state hash or pending-signup token), scoped to the OAuth routes. */
export function setOAuthCookie(reply: FastifyReply, name: string, value: string): void {
  reply.header("Set-Cookie", oauthCookie(name, value, OAUTH_COOKIE_MAX_AGE_SECONDS));
}

export function clearOAuthCookie(reply: FastifyReply, name: string): void {
  reply.header("Set-Cookie", oauthCookie(name, "", 0));
}
