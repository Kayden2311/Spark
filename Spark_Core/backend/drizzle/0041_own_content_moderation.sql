-- A moderator cannot restore their own content (rule CNT-10, Documents/business/content.md).
-- Hiding it resolved its reports and restoring it brought it back, so they decided about reports on themselves.
-- ws_moderate_content answers own_content for restore and for dismiss, which answered forbidden before.
-- Outcomes: ok; unchanged; not_found; forbidden; hidden_by_staff; own_content.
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
  -- Moderators may hide what they wrote; whether it stays or comes back is somebody else's decision.
  IF p_action <> 'hide' AND actor IS NOT DISTINCT FROM (SELECT CASE WHEN p_kind = 'post' THEN target_post.author_user_id ELSE target_comment.author_user_id END) THEN
    RETURN QUERY SELECT 'own_content'::text, NULL::text, NULL::integer; RETURN;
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
