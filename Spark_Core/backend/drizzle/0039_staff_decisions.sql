-- Staff decisions about content and campaigns (rules decided on 2026-12-25: GOV-9 to GOV-12).
-- 1. moderation_status gains 'hidden_by_staff'. Readers already ask for 'visible', so both kinds of hidden stay hidden;
--    only a decision to show something again has to know who hid it.
-- 2. staff_resolve_report: hide closes every open report on the content; staff cannot dismiss or keep what they wrote;
--    a resolved report can bring back content that staff hid (before, nobody at Spark could undo a hide).
-- 3. ws_moderate_content: a community cannot restore what staff hid.
-- 4. staff_review_campaign: nobody from the advertiser's workspace reviews its campaign.
-- 5. staff_report_context and staff_user_risk count both kinds of hidden.
ALTER TABLE spark.posts DROP CONSTRAINT posts_moderation_status_allowed,
  ADD CONSTRAINT posts_moderation_status_allowed CHECK (moderation_status IN ('visible','hidden','hidden_by_staff'));
--> statement-breakpoint
ALTER TABLE spark.post_comments DROP CONSTRAINT post_comments_moderation_status_allowed,
  ADD CONSTRAINT post_comments_moderation_status_allowed CHECK (moderation_status IN ('visible','hidden','hidden_by_staff'));
--> statement-breakpoint
-- Content that is hidden now because staff hid it: the audit log has the hide and nobody restored it since.
UPDATE spark.posts c SET moderation_status = 'hidden_by_staff', version = c.version + 1
  WHERE c.moderation_status = 'hidden' AND EXISTS (
    SELECT 1 FROM spark.content_reports r
    JOIN spark.platform_audit_events e ON e.target_type = 'report' AND e.target_id = r.id AND e.action = 'report.hide'
    WHERE r.tenant_id = c.tenant_id AND r.post_id = c.id AND NOT EXISTS (
      SELECT 1 FROM spark.moderation_actions a
      WHERE a.tenant_id = c.tenant_id AND a.post_id = c.id AND a.action = 'restore' AND a.created_at > e.created_at));
--> statement-breakpoint
UPDATE spark.post_comments c SET moderation_status = 'hidden_by_staff', version = c.version + 1
  WHERE c.moderation_status = 'hidden' AND EXISTS (
    SELECT 1 FROM spark.content_reports r
    JOIN spark.platform_audit_events e ON e.target_type = 'report' AND e.target_id = r.id AND e.action = 'report.hide'
    WHERE r.tenant_id = c.tenant_id AND r.comment_id = c.id AND NOT EXISTS (
      SELECT 1 FROM spark.moderation_actions a
      WHERE a.tenant_id = c.tenant_id AND a.comment_id = c.id AND a.action = 'restore' AND a.created_at > e.created_at));
--> statement-breakpoint
-- Staff decide one report. Outcomes: ok; not_found; already_closed (except restore of content that staff hid, from a
-- resolved report); own_content (the actor wrote it: hiding it is fine, clearing it is not).
-- hide closes every open report on the same content, one moderation_actions row each. restore and dismiss_report close
-- only this report. The audit log gets one row per decision, with the number of reports it closed.
CREATE OR REPLACE FUNCTION spark.staff_resolve_report(p_report uuid, p_action text, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := spark.require_platform_role(ARRAY['super_admin','platform_admin','content_moderator']);
  report spark.content_reports%ROWTYPE; label text; locked_post uuid; author uuid; current_status text; closed integer;
BEGIN
  IF p_action NOT IN ('hide','restore','dismiss_report') THEN
    RAISE EXCEPTION 'Invalid moderation action' USING ERRCODE = '22023';
  END IF;
  PERFORM spark.require_reason(p_reason);
  -- Lock order shared with ws_moderate_content: post, then comment, then report.
  SELECT * INTO report FROM spark.content_reports r WHERE r.id = p_report;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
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
  IF report.status NOT IN ('open','reviewing')
      AND NOT (p_action = 'restore' AND report.status = 'resolved' AND current_status IS NOT DISTINCT FROM 'hidden_by_staff') THEN
    RETURN 'already_closed';
  END IF;
  IF p_action <> 'hide' AND author IS NOT DISTINCT FROM actor THEN RETURN 'own_content'; END IF;
  IF p_action IN ('hide','restore') THEN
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
    SELECT report.tenant_id, report.community_id, c.id, report.post_id, report.comment_id, actor, p_action, btrim(p_reason) FROM closing c;
  GET DIAGNOSTICS closed = ROW_COUNT;
  IF closed = 0 THEN
    INSERT INTO spark.moderation_actions (tenant_id, community_id, report_id, post_id, comment_id, actor_user_id, action, reason)
      VALUES (report.tenant_id, report.community_id, report.id, report.post_id, report.comment_id, actor, p_action, btrim(p_reason));
  END IF;
  SELECT c.name INTO label FROM spark.communities c WHERE c.id = report.community_id;
  PERFORM spark.record_platform_audit(actor, CASE p_action WHEN 'dismiss_report' THEN 'report.dismiss' ELSE 'report.' || p_action END,
    'report', report.id, 'Report in ' || coalesce(label, 'unknown community'), p_reason,
    jsonb_build_object('reasonCode', report.reason_code, 'targetKind', CASE WHEN report.comment_id IS NOT NULL THEN 'comment' ELSE 'post' END,
      'reportsClosed', closed));
  RETURN 'ok';
END $$;
--> statement-breakpoint
-- 0038 plus one outcome: restore answers hidden_by_staff when staff hid the content. hide on such content still closes
-- its open reports and leaves the status alone.
CREATE OR REPLACE FUNCTION spark.ws_moderate_content(p_kind text, p_target uuid, p_action text, p_reason text)
RETURNS TABLE(outcome text, moderation_status text, reports_closed integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE actor uuid := spark.require_session_actor(); clean_reason text := btrim(p_reason);
  target_community uuid; target_post_id uuid; target spark.communities%ROWTYPE; target_post spark.posts%ROWTYPE; target_comment spark.post_comments%ROWTYPE;
  current_status text; open_count integer; closed integer := 0; next_status text; close_status text; close_action text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('post','comment') THEN RAISE EXCEPTION 'Invalid report target' USING ERRCODE = '22023'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('hide','restore','dismiss') THEN RAISE EXCEPTION 'Invalid moderation action' USING ERRCODE = '22023'; END IF;
  IF clean_reason IS NULL OR length(clean_reason) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Invalid moderation reason' USING ERRCODE = '22023'; END IF;
  IF p_kind = 'post' THEN
    SELECT p.community_id, p.id INTO target_community, target_post_id FROM spark.posts p WHERE p.id = p_target;
  ELSE
    SELECT pc.community_id, pc.post_id INTO target_community, target_post_id FROM spark.post_comments pc WHERE pc.id = p_target;
  END IF;
  IF target_community IS NULL THEN RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::integer; RETURN; END IF;
  target := spark.lock_community_content(target_community);
  IF target.id IS NULL THEN RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::integer; RETURN; END IF;
  IF p_kind = 'post' THEN
    SELECT * INTO target_post FROM spark.posts p WHERE p.id = target_post_id AND p.tenant_id = target.tenant_id FOR UPDATE;
    IF NOT FOUND OR NOT spark.can_read_post(target_post.tenant_id, target_post.id) THEN RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::integer; RETURN; END IF;
    current_status := target_post.moderation_status;
  ELSE
    SELECT * INTO target_post FROM spark.posts p WHERE p.id = target_post_id AND p.tenant_id = target.tenant_id FOR SHARE;
    IF NOT FOUND OR NOT spark.can_read_post(target_post.tenant_id, target_post.id) THEN RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::integer; RETURN; END IF;
    SELECT * INTO target_comment FROM spark.post_comments pc WHERE pc.id = p_target AND pc.tenant_id = target.tenant_id FOR UPDATE;
    IF NOT FOUND OR target_comment.deleted_at IS NOT NULL
        OR (target_comment.moderation_status <> 'visible' AND NOT spark.can_moderate_community(target.id)) THEN
      RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::integer; RETURN;
    END IF;
    current_status := target_comment.moderation_status;
  END IF;
  IF NOT spark.can_moderate_community(target.id) THEN RETURN QUERY SELECT 'forbidden'::text, NULL::text, NULL::integer; RETURN; END IF;
  -- A moderator cannot dismiss reports on their own content (hide and restore of it stay allowed).
  IF p_action = 'dismiss' AND actor IS NOT DISTINCT FROM (SELECT CASE WHEN p_kind = 'post' THEN target_post.author_user_id ELSE target_comment.author_user_id END) THEN
    RETURN QUERY SELECT 'forbidden'::text, NULL::text, NULL::integer; RETURN;
  END IF;

  SELECT count(*)::integer INTO open_count FROM (SELECT 1 FROM spark.content_reports r
    WHERE r.tenant_id = target.tenant_id AND r.status IN ('open','reviewing')
      AND ((p_kind = 'post' AND r.post_id = p_target) OR (p_kind = 'comment' AND r.comment_id = p_target)) FOR UPDATE) locked;

  next_status := current_status;
  IF p_action = 'hide' THEN
    IF current_status <> 'visible' AND open_count = 0 THEN RETURN QUERY SELECT 'unchanged'::text, current_status, 0; RETURN; END IF;
    IF current_status = 'visible' THEN next_status := 'hidden'; END IF;
    close_status := 'resolved'; close_action := 'hide';
  ELSIF p_action = 'dismiss' THEN
    IF open_count = 0 THEN RETURN QUERY SELECT 'unchanged'::text, current_status, 0; RETURN; END IF;
    close_status := 'dismissed'; close_action := 'dismiss_report';
  ELSE
    IF current_status = 'visible' THEN RETURN QUERY SELECT 'unchanged'::text, current_status, 0; RETURN; END IF;
    IF current_status = 'hidden_by_staff' THEN RETURN QUERY SELECT 'hidden_by_staff'::text, NULL::text, NULL::integer; RETURN; END IF;
    next_status := 'visible';
  END IF;

  IF next_status <> current_status THEN
    IF p_kind = 'post' THEN
      UPDATE spark.posts p SET moderation_status = next_status, version = p.version + 1 WHERE p.id = target_post.id;
    ELSE
      UPDATE spark.post_comments pc SET moderation_status = next_status, version = pc.version + 1 WHERE pc.id = target_comment.id;
    END IF;
  END IF;
  IF close_status IS NOT NULL AND open_count > 0 THEN
    WITH closing AS (
      UPDATE spark.content_reports r SET status = close_status, resolved_at = now()
        WHERE r.tenant_id = target.tenant_id AND r.status IN ('open','reviewing')
          AND ((p_kind = 'post' AND r.post_id = p_target) OR (p_kind = 'comment' AND r.comment_id = p_target))
        RETURNING r.id)
    INSERT INTO spark.moderation_actions (tenant_id, community_id, report_id, post_id, comment_id, actor_user_id, action, reason)
      SELECT target.tenant_id, target.id, c.id, CASE WHEN p_kind = 'post' THEN p_target END, CASE WHEN p_kind = 'comment' THEN p_target END,
        actor, close_action, clean_reason FROM closing c;
    GET DIAGNOSTICS closed = ROW_COUNT;
  END IF;
  IF closed = 0 THEN
    INSERT INTO spark.moderation_actions (tenant_id, community_id, report_id, post_id, comment_id, actor_user_id, action, reason)
      VALUES (target.tenant_id, target.id, NULL, CASE WHEN p_kind = 'post' THEN p_target END, CASE WHEN p_kind = 'comment' THEN p_target END,
        actor, p_action, clean_reason);
  END IF;
  RETURN QUERY SELECT 'ok'::text, next_status, closed;
END $$;
--> statement-breakpoint
-- 0011 plus one outcome: own_workspace, the actor has a place in the advertiser's workspace (active or suspended).
CREATE OR REPLACE FUNCTION spark.staff_review_campaign(p_campaign uuid, p_decision text, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := spark.require_platform_role(ARRAY['super_admin','platform_admin','campaign_moderator']);
  campaign spark.promotion_campaigns%ROWTYPE; next_version integer;
BEGIN
  IF p_decision NOT IN ('approve','reject') THEN
    RAISE EXCEPTION 'Invalid campaign review' USING ERRCODE = '22023';
  END IF;
  PERFORM spark.require_reason(p_reason);
  SELECT * INTO campaign FROM spark.promotion_campaigns c WHERE c.id = p_campaign FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF campaign.review_status <> 'pending' THEN RETURN 'not_pending'; END IF;
  IF EXISTS (SELECT 1 FROM spark.workspace_memberships m
      WHERE m.tenant_id = campaign.tenant_id AND m.user_id = actor AND m.status <> 'left') THEN
    RETURN 'own_workspace';
  END IF;
  IF p_decision = 'approve' THEN
    PERFORM 1 FROM spark.communities c
      WHERE c.id = campaign.community_id AND c.archived_at IS NULL AND c.frozen_at IS NULL
      FOR SHARE;
    IF NOT FOUND THEN RETURN 'community_unavailable'; END IF;
  END IF;
  next_version := campaign.version + 1;
  UPDATE spark.promotion_campaigns SET
    review_status = CASE p_decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END,
    approved_version = CASE p_decision WHEN 'approve' THEN next_version END,
    version = next_version
  WHERE id = campaign.id;
  INSERT INTO spark.promotion_reviews (tenant_id, campaign_id, campaign_version, reviewer_user_id, decision, reason)
    VALUES (campaign.tenant_id, campaign.id, next_version, actor, p_decision, btrim(p_reason));
  PERFORM spark.record_platform_audit(actor, 'campaign.' || p_decision, 'campaign', campaign.id, campaign.name, p_reason,
    jsonb_build_object('version', next_version));
  RETURN 'ok';
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION spark.staff_report_context(p_report uuid)
RETURNS TABLE(author_id uuid, author_name text, author_status text, author_joined timestamptz, author_reports bigint, author_hidden bigint, community_open_reports bigint, reporter_reports bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE report spark.content_reports%ROWTYPE; author uuid;
BEGIN
  PERFORM spark.require_platform_role(ARRAY['super_admin','platform_admin','content_moderator']);
  SELECT * INTO report FROM spark.content_reports r WHERE r.id = p_report;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT coalesce(
    (SELECT c.author_user_id FROM spark.post_comments c WHERE c.id = report.comment_id AND c.tenant_id = report.tenant_id),
    (SELECT p.author_user_id FROM spark.posts p WHERE p.id = report.post_id AND p.tenant_id = report.tenant_id)) INTO author;
  RETURN QUERY
  SELECT author, u.display_name, u.status, u.created_at,
    (SELECT count(*) FROM spark.content_reports r
      LEFT JOIN spark.posts p ON p.id = r.post_id AND p.tenant_id = r.tenant_id
      LEFT JOIN spark.post_comments c ON c.id = r.comment_id AND c.tenant_id = r.tenant_id
      WHERE coalesce(c.author_user_id, p.author_user_id) = author),
    (SELECT count(*) FROM spark.posts p WHERE p.author_user_id = author AND p.moderation_status <> 'visible')
      + (SELECT count(*) FROM spark.post_comments c WHERE c.author_user_id = author AND c.moderation_status <> 'visible'),
    (SELECT count(*) FROM spark.content_reports r WHERE r.community_id = report.community_id AND r.status IN ('open','reviewing')),
    (SELECT count(*) FROM spark.content_reports r WHERE r.reporter_user_id = report.reporter_user_id)
  FROM (SELECT 1) AS one LEFT JOIN spark.users u ON u.id = author;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION spark.staff_user_risk(p_users uuid[])
RETURNS TABLE(user_id uuid, hidden_posts bigint, hidden_comments bigint, reports_against bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM spark.require_platform_role(ARRAY['super_admin','platform_admin']);
  IF p_users IS NULL OR cardinality(p_users) > 100 THEN
    RAISE EXCEPTION 'Invalid limit' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT u.id,
    (SELECT count(*) FROM spark.posts p WHERE p.author_user_id = u.id AND p.moderation_status <> 'visible'),
    (SELECT count(*) FROM spark.post_comments c WHERE c.author_user_id = u.id AND c.moderation_status <> 'visible'),
    (SELECT count(*) FROM spark.content_reports r
      LEFT JOIN spark.posts p ON p.id = r.post_id AND p.tenant_id = r.tenant_id
      LEFT JOIN spark.post_comments c ON c.id = r.comment_id AND c.tenant_id = r.tenant_id
      WHERE coalesce(c.author_user_id, p.author_user_id) = u.id)
  FROM unnest(p_users) AS u(id);
END $$;
