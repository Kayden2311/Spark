-- Invitation proof (A1): an emailed workspace invitation proves access to the invited inbox, so a signed-in
-- user whose primary email equals the invited address can mark it verified with the invitation token.
-- It does not accept the invitation; the existing accept route does that afterwards. Callable only by
-- spark_auth, like the other credential functions in 0042.
-- verified | already_verified | mismatch | invalid_invitation. A session that is not live, or a token that is
-- unknown, malformed, not pending, expired or of an archived workspace, is invalid_invitation.
CREATE FUNCTION spark.auth_verify_email_by_invitation(p_session_hash bytea, p_invitation_token_hash bytea) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE actor uuid; invited text; primary_email uuid; primary_normalized text; verified timestamptz;
BEGIN
  IF p_invitation_token_hash IS NULL OR octet_length(p_invitation_token_hash) <> 32 THEN RETURN 'invalid_invitation'; END IF;
  SELECT l.user_id INTO actor FROM spark.account_live_session(p_session_hash) l;
  IF actor IS NULL THEN RETURN 'invalid_invitation'; END IF;
  SELECT i.email_normalized INTO invited FROM spark.workspace_invitations i JOIN spark.workspaces w ON w.id = i.tenant_id
    WHERE i.token_hash = p_invitation_token_hash AND i.status = 'pending' AND i.expires_at > now()
      AND w.status = 'active' AND w.archived_at IS NULL;
  IF invited IS NULL THEN RETURN 'invalid_invitation'; END IF;
  SELECT e.id, e.normalized_email, e.verified_at INTO primary_email, primary_normalized, verified
    FROM spark.user_emails e WHERE e.user_id = actor AND e.is_primary FOR UPDATE;
  IF primary_email IS NULL OR primary_normalized IS DISTINCT FROM invited THEN RETURN 'mismatch'; END IF;
  IF verified IS NOT NULL THEN RETURN 'already_verified'; END IF;
  UPDATE spark.user_emails e SET verified_at = now() WHERE e.id = primary_email;
  RETURN 'verified';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION spark.auth_verify_email_by_invitation(bytea,bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION spark.auth_verify_email_by_invitation(bytea,bytea) FROM spark_app, spark_auth, spark_worker;
GRANT EXECUTE ON FUNCTION spark.auth_verify_email_by_invitation(bytea,bytea) TO spark_auth;
