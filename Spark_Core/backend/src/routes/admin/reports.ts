import type { FastifyInstance } from "fastify";

import { moderationStatuses } from "../../infrastructure/database/schema.js";
import { answers } from "../outcomes.js";
import { pageSize, toPage, withoutCursor } from "../pagination.js";
import { problem } from "../responses.js";
import { count } from "../schemas.js";
import { CONTENT_STAFF, MUTATION_RATE_LIMIT, idParams, pageQueryProperties, readCursor, reasonProperty, type StaffGuard } from "./guard.js";

const REPORT_STATUSES = ["open", "reviewing", "resolved", "dismissed"] as const;
type ReportStatus = (typeof REPORT_STATUSES)[number];

interface ReportRow {
  id: string;
  cursor_ts: string;
  community_id: string;
  community_name: string | null;
  community_slug: string | null;
  post_id: string | null;
  comment_id: string | null;
  reporter_user_id: string;
  reporter_name: string | null;
  reason_code: string;
  details: string | null;
  status: ReportStatus;
  created_at: Date;
  resolved_at: Date | null;
  post_title: string | null;
  post_body: string | null;
  post_moderation_status: string | null;
  comment_body: string | null;
  comment_moderation_status: string | null;
}

const reportSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    status: { type: "string", enum: REPORT_STATUSES },
    reasonCode: { type: "string" },
    details: { type: ["string", "null"] },
    createdAt: { type: "string", format: "date-time" },
    resolvedAt: { type: ["string", "null"], format: "date-time" },
    community: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, slug: { type: "string" } } },
    reporter: { type: "object", properties: { id: { type: "string" }, displayName: { type: "string" } } },
    target: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["post", "comment"] },
        id: { type: "string" },
        title: { type: ["string", "null"] },
        body: { type: "string" },
        moderationStatus: { type: "string", enum: moderationStatuses },
      },
    },
  },
} as const;

function toReport(row: ReportRow) {
  const isComment = row.comment_id !== null;
  return {
    id: row.id,
    cursorTs: row.cursor_ts,
    status: row.status,
    reasonCode: row.reason_code,
    details: row.details,
    createdAt: row.created_at.toISOString(),
    resolvedAt: row.resolved_at?.toISOString() ?? null,
    community: { id: row.community_id, name: row.community_name ?? "Unknown community", slug: row.community_slug ?? "" },
    // Reporter identity is visible only to staff who hold a reports role (enforced by staff_list_reports).
    reporter: { id: row.reporter_user_id, displayName: row.reporter_name ?? "Unknown member" },
    target: {
      kind: isComment ? "comment" : "post",
      id: (isComment ? row.comment_id : row.post_id) ?? "",
      title: isComment ? null : row.post_title,
      body: (isComment ? row.comment_body : row.post_body) ?? "",
      moderationStatus: (isComment ? row.comment_moderation_status : row.post_moderation_status) ?? "visible",
    },
  };
}

interface PreviewRow {
  post_id: string | null;
  post_title: string | null;
  post_body: string | null;
  post_status: string | null;
  post_created_at: Date | null;
  post_deleted: boolean | null;
  post_author_id: string | null;
  post_author_name: string | null;
  post_comment_count: string | null;
  comment_id: string | null;
  comment_body: string | null;
  comment_status: string | null;
  comment_created_at: Date | null;
  comment_deleted: boolean | null;
  comment_author_id: string | null;
  comment_author_name: string | null;
}

function contentSchema(withComments: boolean) {
  return {
    type: "object",
    properties: {
      id: { type: "string" },
      title: { type: ["string", "null"] },
      body: { type: "string" },
      moderationStatus: { type: "string", enum: moderationStatuses },
      deleted: { type: "boolean" },
      createdAt: { type: "string", format: "date-time" },
      author: {
        anyOf: [
          { type: "object", properties: { id: { type: "string" }, displayName: { type: "string" } } },
          { type: "null" },
        ],
      },
      ...(withComments ? { commentCount: { type: "integer" } } : {}),
    },
  } as const;
}

const LIST_SQL = "SELECT *, created_at::text AS cursor_ts FROM spark.staff_list_reports($1, $2, $3::timestamptz, $4, $5)";

const TOP_COMMUNITIES = 5;
const hours = { type: ["number", "null"] } as const;

interface ReportDayRow {
  day: string;
  opened: string;
  closed: string;
  backlog: string;
  median_hours_to_close: string | null;
}

const hoursOrNull = (value: string | null | undefined) => (value === null || value === undefined ? null : Number(value));

const resolveAnswer = answers("staff_resolve_report", ["ok"], {
  not_found: [404, "Not Found", "report_not_found", "Report does not exist."],
  own_content: [403, "Forbidden", "own_content", "You wrote this, so another staff member has to decide. You can still hide it."],
  already_closed: [409, "Conflict", "report_already_closed", "This report has already been resolved or dismissed."],
  not_hidden: [409, "Conflict", "not_hidden", "Staff do not hide this content any more, so there is nothing to show again."],
});

export function registerReportRoutes(app: FastifyInstance, guard: StaffGuard): void {
  app.get<{ Querystring: { status?: ReportStatus; cursor?: string; limit?: number } }>(
    "/api/v1/admin/reports",
    {
      schema: {
        querystring: {
          type: "object",
          properties: { status: { type: "string", enum: REPORT_STATUSES }, ...pageQueryProperties },
          additionalProperties: false,
        },
        response: {
          200: { type: "object", required: ["items", "nextCursor"], properties: { items: { type: "array", items: reportSchema }, nextCursor: { type: ["string", "null"] } } },
        },
      },
    },
    async (request, reply) => {
      const staff = await guard.authorize(request, reply, CONTENT_STAFF);
      if (!staff) return reply;
      const cursor = readCursor(request, reply, request.query.cursor);
      if (cursor === undefined) return reply;
      const limit = pageSize(request.query.limit);
      const rows = await guard.run(request, reply, staff, async (client) =>
        (await client.query<ReportRow>(LIST_SQL, [request.query.status ?? "open", null, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1])).rows);
      if (reply.sent || !rows) return reply;
      return toPage(rows.map(toReport), limit);
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/admin/reports/:id",
    { schema: { params: idParams, response: { 200: reportSchema } } },
    async (request, reply) => {
      const staff = await guard.authorize(request, reply, CONTENT_STAFF);
      if (!staff) return reply;
      const rows = await guard.run(request, reply, staff, async (client) =>
        (await client.query<ReportRow>(LIST_SQL, [null, request.params.id, null, null, 1])).rows);
      if (reply.sent) return reply;
      const row = rows?.[0];
      if (!row) return problem(request, reply, 404, "Not Found", "report_not_found", "Report does not exist.");
      return withoutCursor(toReport(row));
    },
  );

  // Queue health for the range: flow in and out, current backlog and median time to a decision, plus
  // the open queue by reason and by community and a daily flow and backlog series.
  app.get<{ Querystring: { days: number } }>(
    "/api/v1/admin/reports/stats",
    {
      schema: {
        querystring: {
          type: "object",
          // Fastify's validator strips unknown keys instead of failing (removeAdditional); propertyNames makes them a 400.
          propertyNames: { enum: ["days"] },
          properties: { days: { type: "integer", minimum: 7, maximum: 365, default: 30 } },
          additionalProperties: false,
        },
        response: {
          200: {
            type: "object",
            required: ["days", "opened", "closed", "backlog", "medianHoursToClose", "reasons", "topCommunities", "series"],
            properties: {
              days: { type: "integer" },
              opened: { type: "integer" },
              closed: { type: "integer" },
              backlog: { type: "integer" },
              medianHoursToClose: hours,
              reasons: { type: "array", items: { type: "object", properties: { reason: { type: "string" }, count } } },
              topCommunities: {
                type: "array",
                items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, slug: { type: "string" }, count } },
              },
              series: {
                type: "array",
                items: { type: "object", properties: { day: { type: "string", format: "date" }, opened: count, closed: count, backlog: count, medianHoursToClose: hours } },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const staff = await guard.authorize(request, reply, CONTENT_STAFF);
      if (!staff) return reply;
      const { days } = request.query;
      const data = await guard.run(request, reply, staff, async (client) => {
        // One transaction client runs one query at a time, so these run in sequence.
        const stats = await client.query<{ opened: string; closed: string; backlog: string; median_hours_to_close: string | null }>("SELECT * FROM spark.staff_report_stats($1)", [days]);
        const reasons = await client.query<{ reason: string; open_count: string }>("SELECT reason, open_count FROM spark.staff_report_reasons()");
        const top = await client.query<{ community_id: string; name: string; slug: string; open_count: string }>(
          "SELECT community_id, name, slug, open_count FROM spark.staff_report_top_communities($1)",
          [TOP_COMMUNITIES],
        );
        const series = await client.query<ReportDayRow>(
          "SELECT day::text AS day, opened, closed, backlog, median_hours_to_close FROM spark.staff_report_daily($1)",
          [days],
        );
        return { stats: stats.rows[0], reasons: reasons.rows, top: top.rows, series: series.rows };
      });
      if (reply.sent || !data) return reply;
      const row = data.stats;
      return {
        days,
        opened: Number(row?.opened ?? 0),
        closed: Number(row?.closed ?? 0),
        backlog: Number(row?.backlog ?? 0),
        medianHoursToClose: hoursOrNull(row?.median_hours_to_close),
        reasons: data.reasons.map((entry) => ({ reason: entry.reason, count: Number(entry.open_count) })),
        topCommunities: data.top.map((entry) => ({ id: entry.community_id, name: entry.name, slug: entry.slug, count: Number(entry.open_count) })),
        series: data.series.map((point) => ({
          day: point.day,
          opened: Number(point.opened),
          closed: Number(point.closed),
          backlog: Number(point.backlog),
          medianHoursToClose: hoursOrNull(point.median_hours_to_close),
        })),
      };
    },
  );

  // Who wrote the reported content and how often their content has been reported or hidden before.
  app.get<{ Params: { id: string } }>(
    "/api/v1/admin/reports/:id/context",
    {
      schema: {
        params: idParams,
        response: {
          200: {
            type: "object",
            properties: {
              author: {
                anyOf: [
                  {
                    type: "object",
                    properties: { id: { type: "string" }, displayName: { type: "string" }, status: { type: "string" }, joinedAt: { type: "string", format: "date-time" }, reportsAgainst: { type: "integer" }, hiddenContent: { type: "integer" } },
                  },
                  { type: "null" },
                ],
              },
              communityOpenReports: { type: "integer" },
              reporterReportsFiled: { type: "integer" },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const staff = await guard.authorize(request, reply, CONTENT_STAFF);
      if (!staff) return reply;
      const rows = await guard.run(request, reply, staff, async (client) =>
        (await client.query<{ author_id: string | null; author_name: string; author_status: string; author_joined: Date; author_reports: string; author_hidden: string; community_open_reports: string; reporter_reports: string }>(
          "SELECT * FROM spark.staff_report_context($1)",
          [request.params.id],
        )).rows);
      if (reply.sent || !rows) return reply;
      const row = rows[0];
      if (!row) return problem(request, reply, 404, "Not Found", "report_not_found", "Report does not exist.");
      return {
        author: row.author_id
          ? { id: row.author_id, displayName: row.author_name, status: row.author_status, joinedAt: row.author_joined.toISOString(), reportsAgainst: Number(row.author_reports), hiddenContent: Number(row.author_hidden) }
          : null,
        communityOpenReports: Number(row.community_open_reports),
        reporterReportsFiled: Number(row.reporter_reports),
      };
    },
  );

  // The reported content as members see it: the post with its author and, for a comment, the parent post.
  app.get<{ Params: { id: string } }>(
    "/api/v1/admin/reports/:id/preview",
    {
      schema: {
        params: idParams,
        response: {
          200: {
            type: "object",
            properties: {
              post: { anyOf: [contentSchema(true), { type: "null" }] },
              comment: { anyOf: [contentSchema(false), { type: "null" }] },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const staff = await guard.authorize(request, reply, CONTENT_STAFF);
      if (!staff) return reply;
      const rows = await guard.run(request, reply, staff, async (client) =>
        (await client.query<PreviewRow>("SELECT * FROM spark.staff_report_preview($1)", [request.params.id])).rows);
      if (reply.sent || !rows) return reply;
      const row = rows[0];
      if (!row) return problem(request, reply, 404, "Not Found", "report_not_found", "Report does not exist.");
      const author = (id: string | null, name: string | null) => (id ? { id, displayName: name ?? "Unknown member" } : null);
      return {
        post: row.post_id
          ? {
              id: row.post_id,
              title: row.post_title,
              body: row.post_body ?? "",
              moderationStatus: row.post_status,
              deleted: row.post_deleted,
              createdAt: row.post_created_at?.toISOString(),
              author: author(row.post_author_id, row.post_author_name),
              commentCount: Number(row.post_comment_count ?? 0),
            }
          : null,
        comment: row.comment_id
          ? {
              id: row.comment_id,
              title: null,
              body: row.comment_body ?? "",
              moderationStatus: row.comment_status,
              deleted: row.comment_deleted,
              createdAt: row.comment_created_at?.toISOString(),
              author: author(row.comment_author_id, row.comment_author_name),
            }
          : null,
      };
    },
  );

  app.post<{ Params: { id: string }; Body: { action: "hide" | "restore" | "dismiss" | "show_again"; reason: string } }>(
    "/api/v1/admin/reports/:id/actions",
    {
      config: MUTATION_RATE_LIMIT,
      schema: {
        description: "Decides an open report: hide also closes every other open report on the same content, restore keeps the content visible. show_again works on a resolved report while staff hide its content.",
        params: idParams,
        body: {
          type: "object",
          required: ["action", "reason"],
          properties: { action: { type: "string", enum: ["hide", "restore", "dismiss", "show_again"] }, reason: reasonProperty },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const staff = await guard.authorize(request, reply, CONTENT_STAFF);
      if (!staff) return reply;
      const { action, reason } = request.body;
      const outcome = await guard.run(request, reply, staff, async (client) =>
        (await client.query<{ outcome: string }>("SELECT spark.staff_resolve_report($1, $2, $3) AS outcome", [
          request.params.id,
          action === "dismiss" ? "dismiss_report" : action,
          reason,
        ])).rows[0]?.outcome);
      if (reply.sent) return reply;
      const { refused } = resolveAnswer(outcome);
      if (refused) return problem(request, reply, ...refused);
      return { id: request.params.id, status: action === "dismiss" ? "dismissed" : "resolved" };
    },
  );
}
