-- Account security (A1): the email-verification gate and the credential functions behind verify email,
-- forgot/reset password, change password and session management.
-- Account tokens follow the invitation pattern from 0016: a token is queued with an unknowable placeholder
-- hash and only the worker (spark_worker, no table privileges) issues the real hash when it sends the email,
-- so a raw token never exists in the database. Every credential function below is a SECURITY DEFINER function
-- executable only by spark_auth (auth_*) or spark_worker (worker_*); spark_app gets nothing new.
-- Delivery state, the lease and the attempt count live on the token row, like the outbox.
ALTER TABLE spark.account_tokens
  ADD COLUMN delivery_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN delivery_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN available_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN locked_until timestamptz,
  ADD COLUMN lock_token uuid,
  ADD COLUMN last_error_code text;
--> statement-breakpoint
ALTER TABLE spark.account_tokens
  ADD CONSTRAINT account_tokens_delivery_status_allowed CHECK (delivery_status IN ('pending','sent','failed','skipped')),
  ADD CONSTRAINT account_tokens_delivery_attempts_valid CHECK (delivery_attempts >= 0);
--> statement-breakpoint
-- Tokens that exist before this migration were never mailed by the worker.
UPDATE spark.account_tokens SET delivery_status = 'skipped';
--> statement-breakpoint
-- The claim sweep also touches consumed and expired pending rows, so the predicate is only the status.
CREATE INDEX account_tokens_pending_delivery ON spark.account_tokens (available_at)
  WHERE delivery_status = 'pending';
--> statement-breakpoint
ALTER TABLE spark.sessions
  ADD COLUMN user_agent text,
  ADD CONSTRAINT sessions_user_agent_length CHECK (user_agent IS NULL OR char_length(user_agent) <= 200);
--> statement-breakpoint
-- Grandfathering: every account that exists today keeps working, so its primary email counts as verified.
UPDATE spark.user_emails SET verified_at = COALESCE(verified_at, created_at) WHERE is_primary AND verified_at IS NULL;
--> statement-breakpoint
-- The verification gate. session_actor() feeds every RLS policy and every ws_*/staff_* function, so a session
-- whose primary email is not verified fails closed everywhere. Same signature, so the grants are unchanged.
CREATE OR REPLACE FUNCTION spark.session_actor() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.user_id FROM spark.sessions s JOIN spark.users u ON u.id = s.user_id
  WHERE s.token_hash = decode(nullif(current_setting('spark.session_token_hash', true), ''), 'hex')
    AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active' AND u.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM spark.user_emails e WHERE e.user_id = u.id AND e.is_primary AND e.verified_at IS NOT NULL);
$$;
--> statement-breakpoint
-- Internal helpers for the credential functions. Not executable by any runtime role.
-- The live session behind a token hash: active, unexpired, for an active undeleted user (verified or not).
CREATE FUNCTION spark.account_live_session(p_session_hash bytea)
RETURNS TABLE(session_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id, s.user_id FROM spark.sessions s JOIN spark.users u ON u.id = s.user_id
  WHERE s.token_hash = p_session_hash AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.status = 'active' AND u.deleted_at IS NULL;
$$;
--> statement-breakpoint
-- Queues one email for the user: older unconsumed tokens of the same purpose are consumed (and, if still
-- unsent, skipped) so only the newest link works. The advisory lock serializes concurrent requests per user
-- and purpose; it is taken before any token row lock, and no function takes the two in the opposite order.
CREATE FUNCTION spark.account_queue_token(p_user uuid, p_email uuid, p_purpose text, p_ttl interval) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('account_token:' || p_user::text || ':' || p_purpose, 0));
  UPDATE spark.account_tokens t
    SET consumed_at = now(), delivery_status = CASE WHEN t.delivery_status = 'pending' THEN 'skipped' ELSE t.delivery_status END,
      locked_until = NULL, lock_token = NULL
    WHERE t.user_id = p_user AND t.purpose = p_purpose AND t.consumed_at IS NULL;
  INSERT INTO spark.account_tokens (user_id, user_email_id, purpose, token_hash, expires_at)
    VALUES (p_user, p_email, p_purpose, sha256(convert_to(gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), now() + p_ttl);
END $$;
--> statement-breakpoint
-- Sign-up now queues the verification email for the new primary address (24 hours).
CREATE OR REPLACE FUNCTION spark.auth_register_password(p_display_name text, p_email text, p_password_hash text, p_token_hash bytea, p_expires_at timestamptz)
RETURNS TABLE(user_id uuid, workspace_id uuid, workspace_name text, workspace_slug text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE new_user uuid; new_email uuid; clean_name text := btrim(p_display_name);
BEGIN
  IF clean_name = '' OR p_expires_at <= now() OR p_expires_at > now() + interval '30 days' THEN
    RAISE EXCEPTION 'Invalid registration input' USING ERRCODE = '22023';
  END IF;
  INSERT INTO spark.users (display_name, locale, timezone, status) VALUES (clean_name, 'en', 'UTC', 'active') RETURNING id INTO new_user;
  INSERT INTO spark.user_emails (user_id, email, normalized_email, is_primary, verified_at)
    VALUES (new_user, btrim(p_email), lower(btrim(p_email)), true, NULL) RETURNING id INTO new_email;
  INSERT INTO spark.password_credentials (user_id, password_hash) VALUES (new_user, p_password_hash);
  INSERT INTO spark.sessions (user_id, token_hash, auth_method, expires_at, last_seen_at) VALUES (new_user, p_token_hash, 'password', p_expires_at, now());
  PERFORM spark.account_queue_token(new_user, new_email, 'verify_email', interval '24 hours');
  RETURN QUERY SELECT new_user, NULL::uuid, NULL::text, NULL::text;
END $$;
--> statement-breakpoint
-- The principal gains email_verified (primary email verified). auth_start_session returns the same shape and is
-- re-created below with the new user agent argument.
DROP FUNCTION spark.auth_start_session(uuid, bytea, timestamptz);
--> statement-breakpoint
DROP FUNCTION spark.auth_session_principal(bytea);
--> statement-breakpoint
CREATE FUNCTION spark.auth_session_principal(p_token_hash bytea)
RETURNS TABLE(user_id uuid, display_name text, avatar_url text, email text, platform_roles text[], workspaces jsonb, email_verified boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE session_id uuid; actor uuid;
BEGIN
  SELECT s.id, s.user_id INTO session_id, actor FROM spark.sessions s JOIN spark.users u ON u.id = s.user_id
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active' AND u.deleted_at IS NULL;
  IF actor IS NULL THEN RETURN; END IF;
  UPDATE spark.sessions SET last_seen_at = now() WHERE id = session_id;
  RETURN QUERY SELECT u.id, u.display_name, u.avatar_url,
    (SELECT e.email FROM spark.user_emails e WHERE e.user_id = u.id AND e.is_primary),
    COALESCE((SELECT array_agg(r.role ORDER BY r.created_at) FROM spark.platform_role_assignments r
      WHERE r.user_id = u.id AND r.revoked_at IS NULL), ARRAY[]::text[]),
    COALESCE((SELECT jsonb_agg(jsonb_build_object('workspaceId', w.id, 'workspaceName', w.name, 'workspaceSlug', w.slug, 'role', m.role) ORDER BY m.joined_at)
      FROM spark.workspace_memberships m JOIN spark.workspaces w ON w.id = m.tenant_id
      WHERE m.user_id = u.id AND m.status = 'active' AND w.status = 'active'), '[]'::jsonb),
    EXISTS (SELECT 1 FROM spark.user_emails e WHERE e.user_id = u.id AND e.is_primary AND e.verified_at IS NOT NULL)
  FROM spark.users u WHERE u.id = actor;
END $$;
--> statement-breakpoint
-- Starts a session and returns its principal; the optional user agent is trimmed, stripped of control
-- characters and cut to 200 characters (NULL when nothing is left).
CREATE FUNCTION spark.auth_start_session(p_user_id uuid, p_token_hash bytea, p_expires_at timestamptz, p_user_agent text DEFAULT NULL)
RETURNS TABLE(user_id uuid, display_name text, avatar_url text, email text, platform_roles text[], workspaces jsonb, email_verified boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE agent text := nullif(left(btrim(regexp_replace(coalesce(p_user_agent, ''), '[[:cntrl:]]', '', 'g')), 200), '');
BEGIN
  IF p_expires_at <= now() OR p_expires_at > now() + interval '30 days' THEN
    RAISE EXCEPTION 'Invalid session expiry' USING ERRCODE = '22023';
  END IF;
  UPDATE spark.users u SET last_login_at = now()
    WHERE u.id = p_user_id AND u.status = 'active' AND u.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM spark.password_credentials c WHERE c.user_id = u.id);
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO spark.sessions (user_id, token_hash, auth_method, expires_at, last_seen_at, user_agent)
    VALUES (p_user_id, p_token_hash, 'password', p_expires_at, now(), agent);
  -- Same transaction: either the caller gets the principal or no session row exists.
  RETURN QUERY SELECT * FROM spark.auth_session_principal(p_token_hash);
END $$;
--> statement-breakpoint
-- Verification mail for the signed-in user's primary email. The session may belong to an unverified user.
CREATE FUNCTION spark.auth_request_email_verification(p_session_hash bytea) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE actor uuid; primary_email uuid; verified timestamptz;
BEGIN
  SELECT l.user_id INTO actor FROM spark.account_live_session(p_session_hash) l;
  IF actor IS NULL THEN RETURN 'no_session'; END IF;
  SELECT e.id, e.verified_at INTO primary_email, verified FROM spark.user_emails e WHERE e.user_id = actor AND e.is_primary;
  IF primary_email IS NULL THEN RETURN 'no_session'; END IF;
  IF verified IS NOT NULL THEN RETURN 'already_verified'; END IF;
  PERFORM spark.account_queue_token(actor, primary_email, 'verify_email', interval '24 hours');
  RETURN 'queued';
END $$;
--> statement-breakpoint
-- Redeems a verification link. verified | already_verified | invalid_token (unknown, used or superseded) |
-- expired_token. The token row is locked first, so concurrent redemptions of one link cannot both win.
CREATE FUNCTION spark.auth_verify_email(p_token_hash bytea) RETURNS TABLE(outcome text, user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE tok spark.account_tokens%ROWTYPE; email_verified timestamptz;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
    RAISE EXCEPTION 'Invalid token' USING ERRCODE = '22023';
  END IF;
  SELECT t.* INTO tok FROM spark.account_tokens t WHERE t.token_hash = p_token_hash AND t.purpose = 'verify_email' FOR UPDATE;
  IF NOT FOUND OR tok.consumed_at IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM spark.users u WHERE u.id = tok.user_id AND u.status = 'active' AND u.deleted_at IS NULL) THEN
    RETURN QUERY SELECT 'invalid_token'::text, NULL::uuid; RETURN;
  END IF;
  IF tok.expires_at <= now() THEN RETURN QUERY SELECT 'expired_token'::text, NULL::uuid; RETURN; END IF;
  UPDATE spark.account_tokens t SET consumed_at = now(), locked_until = NULL, lock_token = NULL WHERE t.id = tok.id;
  SELECT e.verified_at INTO email_verified FROM spark.user_emails e WHERE e.id = tok.user_email_id;
  IF email_verified IS NOT NULL THEN RETURN QUERY SELECT 'already_verified'::text, tok.user_id; RETURN; END IF;
  UPDATE spark.user_emails e SET verified_at = now() WHERE e.id = tok.user_email_id;
  RETURN QUERY SELECT 'verified'::text, tok.user_id;
END $$;
--> statement-breakpoint
-- Queues a reset email, silently doing nothing when there is nothing to reset: an unknown, non-primary or
-- oversized address, an inactive account, or an account with neither a password nor a linked identity.
-- An account that only signs in through an identity may still set a password this way.
CREATE FUNCTION spark.auth_request_password_reset(p_email text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE clean_email text := lower(btrim(p_email)); target_user uuid; target_email uuid;
BEGIN
  IF clean_email IS NULL OR clean_email = '' OR length(clean_email) > 254 THEN RETURN; END IF;
  SELECT e.user_id, e.id INTO target_user, target_email FROM spark.user_emails e JOIN spark.users u ON u.id = e.user_id
    WHERE e.normalized_email = clean_email AND e.is_primary AND u.status = 'active' AND u.deleted_at IS NULL
      AND (EXISTS (SELECT 1 FROM spark.password_credentials c WHERE c.user_id = u.id)
        OR EXISTS (SELECT 1 FROM spark.auth_identities i WHERE i.user_id = u.id));
  IF target_user IS NULL THEN RETURN; END IF;
  PERFORM spark.account_queue_token(target_user, target_email, 'reset_password', interval '1 hour');
END $$;
--> statement-breakpoint
-- Redeems a reset link: stores the new Argon2id hash (created if the account had none), signs the user out
-- everywhere, consumes the link and marks the primary email verified, because the link proved inbox access.
-- reset | invalid_token | expired_token. The caller hashes the password; the database only checks its shape.
CREATE FUNCTION spark.auth_reset_password(p_token_hash bytea, p_password_hash text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE tok spark.account_tokens%ROWTYPE;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
    RAISE EXCEPTION 'Invalid token' USING ERRCODE = '22023';
  END IF;
  IF p_password_hash IS NULL OR char_length(p_password_hash) > 512
     OR p_password_hash !~ '^\$argon2id\$v=19\$m=[1-9][0-9]*,t=[1-9][0-9]*,p=[1-9][0-9]*\$[A-Za-z0-9+/]{16,}\$[A-Za-z0-9+/]{32,}$' THEN
    RAISE EXCEPTION 'Invalid password' USING ERRCODE = '22023';
  END IF;
  SELECT t.* INTO tok FROM spark.account_tokens t WHERE t.token_hash = p_token_hash AND t.purpose = 'reset_password' FOR UPDATE;
  IF NOT FOUND OR tok.consumed_at IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM spark.users u WHERE u.id = tok.user_id AND u.status = 'active' AND u.deleted_at IS NULL) THEN
    RETURN 'invalid_token';
  END IF;
  IF tok.expires_at <= now() THEN RETURN 'expired_token'; END IF;
  INSERT INTO spark.password_credentials (user_id, password_hash) VALUES (tok.user_id, p_password_hash)
    ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, password_changed_at = now();
  UPDATE spark.sessions s SET revoked_at = now() WHERE s.user_id = tok.user_id AND s.revoked_at IS NULL;
  UPDATE spark.account_tokens t SET consumed_at = now(), locked_until = NULL, lock_token = NULL
    WHERE t.user_id = tok.user_id AND t.purpose = 'reset_password' AND t.consumed_at IS NULL;
  UPDATE spark.user_emails e SET verified_at = now() WHERE e.id = tok.user_email_id AND e.is_primary AND e.verified_at IS NULL;
  RETURN 'reset';
END $$;
--> statement-breakpoint
-- The caller's current hash so the auth process can verify the old password in Argon2id. No row without a
-- live session or without a password credential.
CREATE FUNCTION spark.auth_password_for_change(p_session_hash bytea) RETURNS TABLE(user_id uuid, password_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.user_id, c.password_hash FROM spark.account_live_session(p_session_hash) l
  JOIN spark.password_credentials c ON c.user_id = l.user_id;
$$;
--> statement-breakpoint
-- Stores the new hash, revokes every other session and consumes outstanding reset links; the calling session stays signed in.
CREATE FUNCTION spark.auth_change_password(p_session_hash bytea, p_password_hash text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE current_session uuid; actor uuid;
BEGIN
  IF p_password_hash IS NULL OR char_length(p_password_hash) > 512
     OR p_password_hash !~ '^\$argon2id\$v=19\$m=[1-9][0-9]*,t=[1-9][0-9]*,p=[1-9][0-9]*\$[A-Za-z0-9+/]{16,}\$[A-Za-z0-9+/]{32,}$' THEN
    RAISE EXCEPTION 'Invalid password' USING ERRCODE = '22023';
  END IF;
  SELECT l.session_id, l.user_id INTO current_session, actor FROM spark.account_live_session(p_session_hash) l;
  IF actor IS NULL THEN RETURN 'no_session'; END IF;
  INSERT INTO spark.password_credentials (user_id, password_hash) VALUES (actor, p_password_hash)
    ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, password_changed_at = now();
  UPDATE spark.sessions s SET revoked_at = now() WHERE s.user_id = actor AND s.id <> current_session AND s.revoked_at IS NULL;
  -- A reset link requested before the change must stop working.
  UPDATE spark.account_tokens t SET consumed_at = now(), delivery_status = CASE WHEN t.delivery_status = 'pending' THEN 'skipped' ELSE t.delivery_status END,
      locked_until = NULL, lock_token = NULL
    WHERE t.user_id = actor AND t.purpose = 'reset_password' AND t.consumed_at IS NULL;
  RETURN 'changed';
END $$;
--> statement-breakpoint
-- The caller's own active sessions, newest first; current marks the session that made the call.
CREATE FUNCTION spark.auth_list_sessions(p_session_hash bytea)
RETURNS TABLE(id uuid, created_at timestamptz, last_seen_at timestamptz, expires_at timestamptz, auth_method text, user_agent text, current boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id, s.created_at, s.last_seen_at, s.expires_at, s.auth_method, s.user_agent, s.token_hash = p_session_hash
  FROM spark.account_live_session(p_session_hash) l JOIN spark.sessions s ON s.user_id = l.user_id
  WHERE s.revoked_at IS NULL AND s.expires_at > now()
  ORDER BY s.created_at DESC, s.id;
$$;
--> statement-breakpoint
-- Revokes one of the caller's own active sessions, the current one included. Another user's id is not_found.
CREATE FUNCTION spark.auth_revoke_session_by_id(p_session_hash bytea, p_session uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE actor uuid;
BEGIN
  SELECT l.user_id INTO actor FROM spark.account_live_session(p_session_hash) l;
  IF actor IS NULL THEN RETURN 'not_found'; END IF;
  UPDATE spark.sessions s SET revoked_at = now()
    WHERE s.id = p_session AND s.user_id = actor AND s.revoked_at IS NULL AND s.expires_at > now();
  RETURN CASE WHEN FOUND THEN 'revoked' ELSE 'not_found' END;
END $$;
--> statement-breakpoint
CREATE FUNCTION spark.auth_revoke_other_sessions(p_session_hash bytea) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE current_session uuid; actor uuid; revoked integer;
BEGIN
  SELECT l.session_id, l.user_id INTO current_session, actor FROM spark.account_live_session(p_session_hash) l;
  IF actor IS NULL THEN RETURN 0; END IF;
  UPDATE spark.sessions s SET revoked_at = now() WHERE s.user_id = actor AND s.id <> current_session AND s.revoked_at IS NULL;
  GET DIAGNOSTICS revoked = ROW_COUNT;
  RETURN revoked;
END $$;
--> statement-breakpoint
-- Worker. Claims up to p_limit pending account emails under one lease; SKIP LOCKED gives concurrent workers
-- disjoint rows. First it settles what can no longer be sent: expired tokens, superseded tokens, a verification
-- for an email that is verified by now (all skipped) and tokens whose lease expired after the fifth attempt (failed).
CREATE FUNCTION spark.worker_claim_account_emails(p_lock_token uuid, p_limit integer, p_lease_seconds integer)
RETURNS TABLE(id uuid, purpose text, email text, display_name text, expires_at timestamptz, attempts integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  IF p_lock_token IS NULL THEN RAISE EXCEPTION 'Invalid lock token' USING ERRCODE = '22023'; END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid claim limit' USING ERRCODE = '22023'; END IF;
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 10 AND 600 THEN
    RAISE EXCEPTION 'Invalid lease duration' USING ERRCODE = '22023';
  END IF;
  UPDATE spark.account_tokens t SET delivery_status = 'skipped', last_error_code = CASE WHEN t.consumed_at IS NOT NULL THEN NULL
      WHEN t.expires_at <= now() THEN 'expired' ELSE 'already_verified' END, locked_until = NULL, lock_token = NULL
    WHERE t.delivery_status = 'pending' AND (t.locked_until IS NULL OR t.locked_until < now())
      AND (t.consumed_at IS NOT NULL OR t.expires_at <= now()
        OR (t.purpose = 'verify_email' AND EXISTS (SELECT 1 FROM spark.user_emails e WHERE e.id = t.user_email_id AND e.verified_at IS NOT NULL)));
  UPDATE spark.account_tokens t SET delivery_status = 'failed', last_error_code = 'lease_expired', locked_until = NULL, lock_token = NULL
    WHERE t.delivery_status = 'pending' AND t.delivery_attempts >= 5 AND t.locked_until < now();
  RETURN QUERY
  WITH due AS (
    SELECT t.id FROM spark.account_tokens t JOIN spark.users u ON u.id = t.user_id
    WHERE t.delivery_status = 'pending' AND t.consumed_at IS NULL AND t.expires_at > now() AND t.available_at <= now()
      AND (t.locked_until IS NULL OR t.locked_until < now()) AND t.user_email_id IS NOT NULL
      AND u.status = 'active' AND u.deleted_at IS NULL
    ORDER BY t.available_at, t.id
    LIMIT p_limit
    FOR UPDATE OF t SKIP LOCKED
  ), claimed AS (
    UPDATE spark.account_tokens t
    SET locked_until = now() + make_interval(secs => p_lease_seconds), lock_token = p_lock_token, delivery_attempts = t.delivery_attempts + 1
    FROM due WHERE t.id = due.id
    RETURNING t.id, t.purpose, t.user_id, t.user_email_id, t.expires_at, t.delivery_attempts, t.available_at
  )
  SELECT c.id, c.purpose, e.email, u.display_name, c.expires_at, c.delivery_attempts
  FROM claimed c JOIN spark.user_emails e ON e.id = c.user_email_id JOIN spark.users u ON u.id = c.user_id
  ORDER BY c.available_at, c.id;
END $$;
--> statement-breakpoint
-- Stores the hash of a freshly generated token, replacing the placeholder (or the hash of an earlier failed
-- attempt). Only while the caller holds the lease on a pending, unconsumed, unexpired token. The raw token
-- never reaches the database.
CREATE FUNCTION spark.worker_issue_account_token(p_id uuid, p_lock_token uuid, p_token_hash bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
    RAISE EXCEPTION 'Invalid token' USING ERRCODE = '22023';
  END IF;
  UPDATE spark.account_tokens t SET token_hash = p_token_hash
    WHERE t.id = p_id AND t.lock_token = p_lock_token AND t.locked_until > now()
      AND t.delivery_status = 'pending' AND t.consumed_at IS NULL AND t.expires_at > now();
  RETURN FOUND;
END $$;
--> statement-breakpoint
-- Records the outcome of a claimed delivery. 'sent' closes it; 'retry' reschedules it (backoff capped at a day)
-- and becomes 'failed' once five attempts were made. False when the lease was lost or the token is settled.
-- Error codes are short identifiers only.
CREATE FUNCTION spark.worker_settle_account_email(p_id uuid, p_lock_token uuid, p_status text, p_error_code text, p_retry_at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('sent','retry') THEN RAISE EXCEPTION 'Invalid settle status' USING ERRCODE = '22023'; END IF;
  IF p_error_code IS NOT NULL AND p_error_code !~ '^[a-z][a-z0-9_]{0,63}$' THEN RAISE EXCEPTION 'Invalid error code' USING ERRCODE = '22023'; END IF;
  IF p_status = 'retry' AND (p_error_code IS NULL OR p_retry_at IS NULL) THEN RAISE EXCEPTION 'Invalid retry' USING ERRCODE = '22023'; END IF;
  IF p_lock_token IS NULL THEN RETURN false; END IF;
  IF p_status = 'sent' THEN
    UPDATE spark.account_tokens t SET delivery_status = 'sent', last_error_code = NULL, locked_until = NULL, lock_token = NULL
      WHERE t.id = p_id AND t.lock_token = p_lock_token AND t.delivery_status = 'pending';
  ELSE
    UPDATE spark.account_tokens t
      SET delivery_status = CASE WHEN t.delivery_attempts >= 5 THEN 'failed' ELSE 'pending' END, last_error_code = p_error_code,
        available_at = least(greatest(p_retry_at, now()), now() + interval '1 day'), locked_until = NULL, lock_token = NULL
      WHERE t.id = p_id AND t.lock_token = p_lock_token AND t.delivery_status = 'pending';
  END IF;
  RETURN FOUND;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION spark.account_live_session(bytea), spark.account_queue_token(uuid,uuid,text,interval),
  spark.auth_session_principal(bytea), spark.auth_start_session(uuid,bytea,timestamptz,text), spark.auth_request_email_verification(bytea),
  spark.auth_verify_email(bytea), spark.auth_request_password_reset(text), spark.auth_reset_password(bytea,text), spark.auth_password_for_change(bytea),
  spark.auth_change_password(bytea,text), spark.auth_list_sessions(bytea), spark.auth_revoke_session_by_id(bytea,uuid), spark.auth_revoke_other_sessions(bytea),
  spark.worker_claim_account_emails(uuid,integer,integer), spark.worker_issue_account_token(uuid,uuid,bytea),
  spark.worker_settle_account_email(uuid,uuid,text,text,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION spark.account_live_session(bytea), spark.account_queue_token(uuid,uuid,text,interval),
  spark.auth_start_session(uuid,bytea,timestamptz,text), spark.auth_request_email_verification(bytea),
  spark.auth_verify_email(bytea), spark.auth_request_password_reset(text), spark.auth_reset_password(bytea,text), spark.auth_password_for_change(bytea),
  spark.auth_change_password(bytea,text), spark.auth_list_sessions(bytea), spark.auth_revoke_session_by_id(bytea,uuid), spark.auth_revoke_other_sessions(bytea),
  spark.worker_claim_account_emails(uuid,integer,integer), spark.worker_issue_account_token(uuid,uuid,bytea),
  spark.worker_settle_account_email(uuid,uuid,text,text,timestamptz) FROM spark_app, spark_auth, spark_worker;
-- auth_session_principal keeps the grants it had before it was re-created: the API reads the principal as
-- spark_app and the auth process as spark_auth.
GRANT EXECUTE ON FUNCTION spark.auth_session_principal(bytea) TO spark_app, spark_auth;
GRANT EXECUTE ON FUNCTION spark.auth_start_session(uuid,bytea,timestamptz,text), spark.auth_request_email_verification(bytea),
  spark.auth_verify_email(bytea), spark.auth_request_password_reset(text), spark.auth_reset_password(bytea,text), spark.auth_password_for_change(bytea),
  spark.auth_change_password(bytea,text), spark.auth_list_sessions(bytea), spark.auth_revoke_session_by_id(bytea,uuid), spark.auth_revoke_other_sessions(bytea) TO spark_auth;
GRANT EXECUTE ON FUNCTION spark.worker_claim_account_emails(uuid,integer,integer), spark.worker_issue_account_token(uuid,uuid,bytea),
  spark.worker_settle_account_email(uuid,uuid,text,text,timestamptz) TO spark_worker;
