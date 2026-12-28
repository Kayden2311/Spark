-- Include unestimated task count per project in weekly digest payloads (INS-10).
-- Replaces spark.worker_weekly_digest_email with the same signature, return type, security mode,
-- and privileges; only adds extra.unestimatedCount (total_count - estimated_count in the same scope
-- as done/total: active sprint for Scrum, otherwise all non-archived issues in the project).
CREATE OR REPLACE FUNCTION spark.worker_weekly_digest_email(p_id uuid, p_lock_token uuid)
RETURNS TABLE(status text, email text, recipient_name text, workspace_name text, workspace_slug text, section text,
  project_key text, project_name text, methodology text, label text, value numeric, extra jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE target spark.scheduled_emails%ROWTYPE; recipient_email text; recipient text; zone text;
  space_name text; space_slug text; window_start timestamptz; window_end timestamptz;
BEGIN
  SELECT * INTO target FROM spark.scheduled_emails s WHERE s.id = p_id AND s.job = 'weekly_digest' AND s.status = 'pending' AND s.tenant_id IS NOT NULL
    AND s.lock_token = p_lock_token;
  IF FOUND THEN
    SELECT e.normalized_email, btrim(u.display_name), u.timezone, w.name, w.slug INTO recipient_email, recipient, zone, space_name, space_slug
    FROM spark.users u
    JOIN spark.user_emails e ON e.user_id = u.id AND e.is_primary
    JOIN spark.workspace_memberships m ON m.user_id = u.id AND m.tenant_id = target.tenant_id AND m.status = 'active'
    JOIN spark.workspaces w ON w.id = m.tenant_id AND w.status = 'active' AND w.archived_at IS NULL
    WHERE u.id = target.user_id AND u.status = 'active' AND u.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM spark.notification_preferences np
        WHERE np.user_id = u.id AND np.kind = 'weekly_digest' AND np.channel = 'email' AND NOT np.enabled)
      AND EXISTS (SELECT 1 FROM spark.projects p WHERE p.tenant_id = target.tenant_id AND p.archived_at IS NULL);
    IF recipient_email IS NOT NULL THEN
      window_end := target.period::timestamp AT TIME ZONE zone;
      window_start := (target.period - 7)::timestamp AT TIME ZONE zone;
      RETURN QUERY
      WITH projects AS (
        SELECT p.id, p.key, p.name, p.methodology, p.start_date, p.target_date
        FROM spark.projects p WHERE p.tenant_id = target.tenant_id AND p.archived_at IS NULL
      ), sprint AS (
        SELECT pr.id AS project_id, sp.id AS sprint_id, sp.name, (sp.starts_at AT TIME ZONE 'UTC')::date AS starts_on, (sp.ends_at AT TIME ZONE 'UTC')::date AS ends_on
        FROM projects pr
        CROSS JOIN LATERAL (
          SELECT s.id, s.name, s.starts_at, s.ends_at FROM spark.sprints s
          WHERE s.tenant_id = target.tenant_id AND s.project_id = pr.id AND s.status = 'active'
          ORDER BY s.started_at DESC, s.id LIMIT 1
        ) sp
        WHERE pr.methodology = 'scrum'
      ), scope AS (
        SELECT pr.id AS project_id, count(*) AS total_count, count(*) FILTER (WHERE st.category = 'done') AS done_count,
          count(i.story_points) AS estimated_count, coalesce(sum(coalesce(i.story_points, 0)), 0) AS total_points,
          coalesce(sum(coalesce(i.story_points, 0)) FILTER (WHERE st.category = 'done'), 0) AS done_points
        FROM projects pr
        JOIN spark.issues i ON i.tenant_id = target.tenant_id AND i.project_id = pr.id AND i.archived_at IS NULL
        JOIN spark.issue_statuses st ON st.tenant_id = i.tenant_id AND st.project_id = i.project_id AND st.id = i.status_id
        LEFT JOIN sprint sp ON sp.project_id = pr.id
        WHERE sp.sprint_id IS NULL OR i.sprint_id = sp.sprint_id
        GROUP BY pr.id
      ), project_lines AS (
        SELECT 1 AS ord, row_number() OVER (ORDER BY pr.key, pr.id) AS rn, 'project'::text AS section, pr.key AS project_key, pr.name AS project_name,
          pr.methodology, NULL::text AS label, NULL::numeric AS value,
          jsonb_build_object('done', CASE WHEN unit.points THEN coalesce(sc.done_points, 0) ELSE coalesce(sc.done_count, 0) END,
            'total', CASE WHEN unit.points THEN coalesce(sc.total_points, 0) ELSE coalesce(sc.total_count, 0) END,
            'unit', CASE WHEN unit.points THEN 'points' ELSE 'count' END,
            'unestimatedCount', coalesce(sc.total_count, 0) - coalesce(sc.estimated_count, 0),
            'windowStart', to_char(win.start_on, 'YYYY-MM-DD'), 'windowEnd', to_char(win.end_on, 'YYYY-MM-DD'),
            'activeSprintName', sp.name) AS extra
        FROM projects pr
        LEFT JOIN scope sc ON sc.project_id = pr.id
        LEFT JOIN sprint sp ON sp.project_id = pr.id
        CROSS JOIN LATERAL (SELECT coalesce(sc.total_count, 0) > 0 AND sc.estimated_count >= sc.total_count * 0.8 AS points) unit
        CROSS JOIN LATERAL (
          SELECT CASE WHEN pr.methodology = 'scrum' THEN sp.starts_on ELSE pr.start_date END AS start_on,
            CASE WHEN pr.methodology = 'scrum' THEN sp.ends_on ELSE pr.target_date END AS end_on
        ) raw
        CROSS JOIN LATERAL (
          SELECT CASE WHEN raw.start_on IS NOT NULL AND raw.end_on IS NOT NULL THEN raw.start_on END AS start_on,
            CASE WHEN raw.start_on IS NOT NULL AND raw.end_on IS NOT NULL THEN raw.end_on END AS end_on
        ) win
      ), snapshots AS (
        SELECT e.created_at, e.changes->'after' AS after,
          lag(e.changes->'after'->>'category') OVER (PARTITION BY e.issue_id ORDER BY e.to_version) AS previous
        FROM spark.issue_events e JOIN projects pr ON pr.id = e.project_id
        WHERE e.tenant_id = target.tenant_id AND e.created_at < window_end AND e.changes->'after'->>'category' IS NOT NULL
      ), completed AS (
        SELECT (s.after->>'assigneeUserId')::uuid AS member_id, count(*) AS total
        FROM snapshots s
        WHERE s.created_at >= window_start AND s.after->>'category' = 'done' AND NOT coalesce((s.after->>'archived')::boolean, false)
          AND s.previous IS DISTINCT FROM 'done' AND s.after->>'assigneeUserId' IS NOT NULL
        GROUP BY 1
      ), member_lines AS (
        SELECT 2 AS ord, row_number() OVER (ORDER BY c.total DESC, btrim(mu.display_name), mu.id) AS rn, 'member'::text AS section,
          NULL::text AS project_key, NULL::text AS project_name, NULL::text AS methodology, btrim(mu.display_name) AS label,
          c.total::numeric AS value, NULL::jsonb AS extra
        FROM completed c JOIN spark.users mu ON mu.id = c.member_id AND mu.deleted_at IS NULL
        JOIN spark.workspace_memberships mm ON mm.tenant_id = target.tenant_id AND mm.user_id = mu.id AND mm.status = 'active'
      ), open_items AS (
        SELECT pr.key AS project_key, i.number, i.title, i.due_date
        FROM spark.issues i
        JOIN projects pr ON pr.id = i.project_id
        JOIN spark.issue_statuses st ON st.tenant_id = i.tenant_id AND st.project_id = i.project_id AND st.id = i.status_id
        WHERE i.tenant_id = target.tenant_id AND i.archived_at IS NULL AND st.category <> 'done' AND i.due_date IS NOT NULL
      ), risk AS (
        SELECT 'at_risk'::text AS section, o.*, row_number() OVER (ORDER BY o.due_date, o.project_key, o.number) AS rn, count(*) OVER () AS total
        FROM open_items o WHERE o.due_date >= target.period AND o.due_date <= target.period + 3
      ), late AS (
        SELECT 'overdue'::text AS section, o.*, row_number() OVER (ORDER BY o.due_date, o.project_key, o.number) AS rn, count(*) OVER () AS total
        FROM open_items o WHERE o.due_date < target.period
      ), item_lines AS (
        SELECT CASE WHEN r.section = 'at_risk' THEN 3 ELSE 4 END AS ord, r.rn, r.section, r.project_key, NULL::text AS project_name, NULL::text AS methodology,
          r.project_key || '-' || r.number || ' ' || r.title AS label, NULL::numeric AS value,
          jsonb_build_object('due', to_char(r.due_date, 'YYYY-MM-DD'), 'total', r.total) AS extra
        FROM (SELECT * FROM risk UNION ALL SELECT * FROM late) r WHERE r.rn <= 10
      ), lines AS (
        SELECT * FROM project_lines UNION ALL SELECT * FROM member_lines UNION ALL SELECT * FROM item_lines
      )
      SELECT 'pending'::text, recipient_email, recipient, space_name, space_slug, l.section, l.project_key, l.project_name, l.methodology,
        l.label, l.value, l.extra
      FROM lines l ORDER BY l.ord, l.rn;
      RETURN;
    END IF;
  END IF;
  RETURN QUERY SELECT 'skipped'::text, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text,
    NULL::text, NULL::numeric, NULL::jsonb;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION spark.worker_weekly_digest_email(uuid,uuid) FROM PUBLIC, spark_app;
GRANT EXECUTE ON FUNCTION spark.worker_weekly_digest_email(uuid,uuid) TO spark_worker;
