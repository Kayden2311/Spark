-- Staff decisions, corrected after an independent review of 0039 (rules GOV-9 to GOV-11, Documents/business/governance.md).
-- * show_again is an action of its own. In 0039, restore did both "keep this content" on an open report and "show it
--   again" on a resolved one, so someone with an old page open undid a colleague's decision to hide.
-- * The workspace and the community are locked first, as every other content function does. Before, a decision and people
--   joining or leaving the community could wait for each other, and PostgreSQL ended one of them.
-- * Staff who wrote the content no longer close reports that arrive after they hid it, by hiding it once more.
-- * A role revoked while the decision waited for a lock is a missing role, not a database error.
-- Outcomes: ok; not_found; already_closed; not_hidden (show_again only: staff do not hide it, or the report is not
-- resolved); own_content. moderation_actions and the audit log record show_again as restore.
CREATE OR REPLACE FUNCTION spark.staff_resolve_report(p_report uuid, p_action text, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := spark.require_platform_role(ARRAY['super_admin','platform_admin','content_moderator']);
  report spark.content_reports%ROWTYPE; label text; locked_post uuid; author uuid; current_status text; closed integer;
  recorded text := CASE p_action WHEN 'show_again' THEN 'restore' ELSE p_action END;
BEGIN
  IF p_action NOT IN ('hide','restore','dismiss_report','show_again') THEN
    RAISE EXCEPTION 'Invalid moderation action' USING ERRCODE = '22023';
  END IF;
  PERFORM spark.require_reason(p_reason);
  SELECT * INTO report FROM spark.content_reports r WHERE r.id = p_report;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  -- Lock order shared with lock_community_content and ws_moderate_content: workspace, community, post, comment, report.
  PERFORM 1 FROM spark.workspaces w WHERE w.id = report.tenant_id FOR SHARE;
  PERFORM 1 FROM spark.communities c WHERE c.id = report.community_id AND c.tenant_id = report.tenant_id FOR SHARE;
  IF report.comment_id IS NOT NULL THEN
    SELECT pc.post_id INTO locked_post FROM spark.post_comments pc WHERE pc.id = report.comment_id AND pc.tenant_id = report.tenant_id;
    PERFORM 1 FROM spark.posts p WHERE p.id = locked_post AND p.tenant_id = report.tenant_id FOR SHARE;
    SELECT pc.author_user_id, pc.moderation_status INTO author, current_status
      FROM spark.post_comments pc WHERE pc.id = report.comment_id AND pc.tenant_id = report.tenant_id FOR UPDATE;
  ELSE
    SELECT p.author_user_id, p.moderation_status INTO author, current_status
      FROM spark.posts p WHERE p.id = report.post_id AND p.tenant_id = report.tenant_id FOR UPDATE;
  END IF;
  SELECT * INTO report FROM spark.content_reports r WHERE r.id = p_report FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  -- The role may have been revoked while this call waited for the locks.
  PERFORM spark.require_platform_role(ARRAY['super_admin','platform_admin','content_moderator']);
  IF p_action = 'show_again' THEN
    IF report.status <> 'resolved' OR current_status IS DISTINCT FROM 'hidden_by_staff' THEN RETURN 'not_hidden'; END IF;
  ELSIF report.status NOT IN ('open','reviewing') THEN
    RETURN 'already_closed';
  END IF;
  -- Hiding what is hidden already, by staff or by the community, closes reports and nothing else members notice.
  IF author IS NOT DISTINCT FROM actor AND (p_action <> 'hide' OR current_status IS DISTINCT FROM 'visible') THEN RETURN 'own_content'; END IF;
  IF p_action <> 'dismiss_report' THEN
    UPDATE spark.posts SET moderation_status = CASE p_action WHEN 'hide' THEN 'hidden_by_staff' ELSE 'visible' END, version = version + 1
      WHERE id = report.post_id AND tenant_id = report.tenant_id;
    UPDATE spark.post_comments SET moderation_status = CASE p_action WHEN 'hide' THEN 'hidden_by_staff' ELSE 'visible' END, version = version + 1
      WHERE id = report.comment_id AND tenant_id = report.tenant_id;
  END IF;
  WITH closing AS (
    UPDATE spark.content_reports r SET status = CASE p_action WHEN 'dismiss_report' THEN 'dismissed' ELSE 'resolved' END, resolved_at = now()
      WHERE r.tenant_id = report.tenant_id AND r.status IN ('open','reviewing')
        AND (r.id = report.id OR (p_action = 'hide' AND (r.post_id = report.post_id OR r.comment_id = report.comment_id)))
      RETURNING r.id)
  INSERT INTO spark.moderation_actions (tenant_id, community_id, report_id, post_id, comment_id, actor_user_id, action, reason)
    SELECT report.tenant_id, report.community_id, c.id, report.post_id, report.comment_id, actor, recorded, btrim(p_reason) FROM closing c;
  GET DIAGNOSTICS closed = ROW_COUNT;
  IF closed = 0 THEN
    INSERT INTO spark.moderation_actions (tenant_id, community_id, report_id, post_id, comment_id, actor_user_id, action, reason)
      VALUES (report.tenant_id, report.community_id, report.id, report.post_id, report.comment_id, actor, recorded, btrim(p_reason));
  END IF;
  SELECT c.name INTO label FROM spark.communities c WHERE c.id = report.community_id;
  PERFORM spark.record_platform_audit(actor, CASE p_action WHEN 'dismiss_report' THEN 'report.dismiss' ELSE 'report.' || recorded END,
    'report', report.id, 'Report in ' || coalesce(label, 'unknown community'), p_reason,
    jsonb_build_object('reasonCode', report.reason_code, 'targetKind', CASE WHEN report.comment_id IS NOT NULL THEN 'comment' ELSE 'post' END,
      'reportsClosed', closed));
  RETURN 'ok';
END $$;
