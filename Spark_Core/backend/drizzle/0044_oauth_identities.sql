-- OAuth identities (A2): sign in with Google or GitHub. The auth process verifies the provider's ID token or
-- profile and then calls these SECURITY DEFINER functions, executable only by spark_auth. They implement the
-- takeover-safe matching rules and create the session in the same transaction:
--   1. a known (provider, issuer, subject) signs into its user (if active);
--   2. else a VERIFIED provider email equal to a VERIFIED primary Spark email links the identity and signs in;
--   3. else any provider email equal to a Spark email that rule 2 does not accept (unverified Spark email,
--      unverified provider email, non-primary address, or a user that already has another identity for the
--      provider) is never linked: link_from_settings;
--   4. else needs_signup, and auth_oauth_create_account creates the account (primary email verified only when
--      the provider verified it; otherwise the email verification gate of 0042 applies).
-- Concurrent calls for one subject or one address are serialized with transaction advisory locks and the rules
-- are re-checked under the lock.
ALTER TABLE spark.auth_identities
  ADD CONSTRAINT auth_identities_user_provider_key UNIQUE (user_id, provider),
  ADD CONSTRAINT auth_identities_provider_allowed CHECK (provider IN ('google','github','mock'));
--> statement-breakpoint
-- Unlinking an identity must not be blocked by the sessions it started, and must not sign the caller out.
-- The sessions keep auth_method 'oauth' and lose their identity reference; the check still forbids an identity
-- reference on a password session.
ALTER TABLE spark.sessions DROP CONSTRAINT sessions_fk_99;
--> statement-breakpoint
ALTER TABLE spark.sessions ADD CONSTRAINT sessions_fk_99 FOREIGN KEY (user_id, authenticated_identity_id)
  REFERENCES spark.auth_identities (user_id, id) ON DELETE SET NULL (authenticated_identity_id);
--> statement-breakpoint
ALTER TABLE spark.sessions DROP CONSTRAINT sessions_identity_method;
--> statement-breakpoint
ALTER TABLE spark.sessions ADD CONSTRAINT sessions_identity_method CHECK (authenticated_identity_id IS NULL OR auth_method = 'oauth');
--> statement-breakpoint
-- Internal helpers. Not executable by any runtime role.
-- Shape checks for the identity key and, when a session is started, the token hash and expiry.
CREATE FUNCTION spark.oauth_validate_identity(p_provider text, p_issuer text, p_subject text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF p_provider IS NULL OR p_provider NOT IN ('google','github','mock')
     OR p_issuer IS NULL OR char_length(btrim(p_issuer)) NOT BETWEEN 1 AND 500
     OR p_subject IS NULL OR char_length(btrim(p_subject)) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Invalid OAuth identity' USING ERRCODE = '22023';
  END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION spark.oauth_validate_session(p_token_hash bytea, p_expires_at timestamptz) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN RAISE EXCEPTION 'Invalid session token' USING ERRCODE = '22023'; END IF;
  IF p_expires_at IS NULL OR p_expires_at <= now() OR p_expires_at > now() + interval '30 days' THEN
    RAISE EXCEPTION 'Invalid session expiry' USING ERRCODE = '22023';
  END IF;
END $$;
--> statement-breakpoint
-- Same normalization as the stored form: trimmed and lowercased; NULL when empty or implausibly long.
CREATE FUNCTION spark.oauth_clean_email(p_email text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN length(lower(btrim(p_email))) BETWEEN 1 AND 254 THEN lower(btrim(p_email)) END;
$$;
--> statement-breakpoint
-- Serializes everything that concerns one provider subject and one address. The lock order of every function here is:
-- identity advisory lock, email advisory lock, auth_identities row lock, users row lock. No function takes them in another order.
CREATE FUNCTION spark.oauth_lock(p_provider text, p_issuer text, p_subject text, p_clean_email text) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('oauth_identity:' || p_provider || chr(1) || p_issuer || chr(1) || p_subject, 0));
  IF p_clean_email IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('oauth_email:' || p_clean_email, 0));
  END IF;
END $$;
--> statement-breakpoint
-- Starts the oauth session of an active user and returns its principal (the shape of auth_start_session).
-- The user agent is trimmed, stripped of control characters and cut to 200 characters.
CREATE FUNCTION spark.oauth_start_session(p_user_id uuid, p_identity_id uuid, p_token_hash bytea, p_expires_at timestamptz, p_user_agent text)
RETURNS TABLE(user_id uuid, display_name text, avatar_url text, email text, platform_roles text[], workspaces jsonb, email_verified boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE agent text := nullif(left(btrim(regexp_replace(coalesce(p_user_agent, ''), '[[:cntrl:]]', '', 'g')), 200), '');
BEGIN
  UPDATE spark.users u SET last_login_at = now() WHERE u.id = p_user_id AND u.status = 'active' AND u.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO spark.sessions (user_id, token_hash, auth_method, authenticated_identity_id, expires_at, last_seen_at, user_agent)
    VALUES (p_user_id, p_token_hash, 'oauth', p_identity_id, p_expires_at, now(), agent);
  RETURN QUERY SELECT * FROM spark.auth_session_principal(p_token_hash);
END $$;
--> statement-breakpoint
-- Sign-in with a provider identity: signed_in | linked_and_signed_in | needs_signup | link_from_settings |
-- account_suspended (inactive or deleted owner). The principal columns are NULL unless a session was started.
-- A known subject also refreshes its provider email and last login. display name and avatar are accepted for a
-- uniform call shape with auth_oauth_create_account and are not used here.
CREATE FUNCTION spark.auth_oauth_sign_in(p_provider text, p_issuer text, p_subject text, p_email text, p_email_verified boolean, p_display_name text,
  p_avatar_url text, p_token_hash bytea, p_expires_at timestamptz, p_user_agent text)
RETURNS TABLE(outcome text, user_id uuid, display_name text, avatar_url text, email text, platform_roles text[], workspaces jsonb, email_verified boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE clean_email text; ident spark.auth_identities%ROWTYPE; match_email spark.user_emails%ROWTYPE; new_identity uuid; target_active boolean;
BEGIN
  PERFORM spark.oauth_validate_identity(p_provider, p_issuer, p_subject);
  PERFORM spark.oauth_validate_session(p_token_hash, p_expires_at);
  clean_email := spark.oauth_clean_email(p_email);
  PERFORM spark.oauth_lock(p_provider, p_issuer, p_subject, clean_email);

  -- Rule 1.
  SELECT i.* INTO ident FROM spark.auth_identities i
    WHERE i.provider = p_provider AND i.issuer = p_issuer AND i.provider_subject = p_subject FOR UPDATE;
  IF FOUND THEN
    IF NOT EXISTS (SELECT 1 FROM spark.users u WHERE u.id = ident.user_id AND u.status = 'active' AND u.deleted_at IS NULL) THEN
      RETURN QUERY SELECT 'account_suspended'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text[], NULL::jsonb, NULL::boolean;
      RETURN;
    END IF;
    UPDATE spark.auth_identities i SET last_login_at = now(), provider_email = coalesce(clean_email, i.provider_email), provider_email_verified = CASE WHEN clean_email IS NULL THEN i.provider_email_verified ELSE coalesce(p_email_verified, false) END
      WHERE i.id = ident.id;
    RETURN QUERY SELECT 'signed_in'::text, p.* FROM spark.oauth_start_session(ident.user_id, ident.id, p_token_hash, p_expires_at, p_user_agent) p;
    RETURN;
  END IF;

  IF clean_email IS NOT NULL THEN
    SELECT e.* INTO match_email FROM spark.user_emails e WHERE e.normalized_email = clean_email;
    IF FOUND THEN
      -- Rule 2 needs a verified provider email AND a verified primary Spark email.
      IF coalesce(p_email_verified, false) AND match_email.is_primary AND match_email.verified_at IS NOT NULL THEN
        SELECT (u.status = 'active' AND u.deleted_at IS NULL) INTO target_active FROM spark.users u WHERE u.id = match_email.user_id FOR UPDATE;
        IF target_active IS DISTINCT FROM true THEN
          RETURN QUERY SELECT 'account_suspended'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text[], NULL::jsonb, NULL::boolean;
          RETURN;
        END IF;
        -- One identity per provider per user: a second subject of the same provider is never linked automatically.
        IF NOT EXISTS (SELECT 1 FROM spark.auth_identities i WHERE i.user_id = match_email.user_id AND i.provider = p_provider) THEN
          INSERT INTO spark.auth_identities (user_id, provider, issuer, provider_subject, provider_email, provider_email_verified, last_login_at)
            VALUES (match_email.user_id, p_provider, p_issuer, p_subject, clean_email, true, now()) RETURNING id INTO new_identity;
          RETURN QUERY SELECT 'linked_and_signed_in'::text, p.* FROM spark.oauth_start_session(match_email.user_id, new_identity, p_token_hash, p_expires_at, p_user_agent) p;
          RETURN;
        END IF;
      END IF;
      -- Rule 3 (and every other match rule 2 refuses): the signed-in owner must link it from settings.
      RETURN QUERY SELECT 'link_from_settings'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text[], NULL::jsonb, NULL::boolean;
      RETURN;
    END IF;
  END IF;

  -- Rule 4.
  RETURN QUERY SELECT 'needs_signup'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text[], NULL::jsonb, NULL::boolean;
END $$;
--> statement-breakpoint
-- Account creation after the user confirmed sign-up: created | identity_in_use | email_in_use | email_unverified. The
-- rules are re-checked under the locks, so concurrent calls for one subject create one user. An account is only ever
-- created from a provider email the provider verified: a missing, blank or unverified one answers email_unverified
-- and creates nothing (nobody may claim an address they have not proven). A verified but malformed address raises
-- 22023. No password credential is created and the primary email starts verified, so no verification mail is queued.
CREATE FUNCTION spark.auth_oauth_create_account(p_provider text, p_issuer text, p_subject text, p_email text, p_email_verified boolean, p_display_name text,
  p_avatar_url text, p_token_hash bytea, p_expires_at timestamptz, p_user_agent text)
RETURNS TABLE(outcome text, user_id uuid, display_name text, avatar_url text, email text, platform_roles text[], workspaces jsonb, email_verified boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE clean_email text; clean_name text; clean_avatar text; new_user uuid; new_identity uuid; failed_constraint text;
BEGIN
  PERFORM spark.oauth_validate_identity(p_provider, p_issuer, p_subject);
  PERFORM spark.oauth_validate_session(p_token_hash, p_expires_at);
  IF p_email_verified IS DISTINCT FROM true OR p_email IS NULL OR btrim(p_email) = '' THEN
    RETURN QUERY SELECT 'email_unverified'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text[], NULL::jsonb, NULL::boolean;
    RETURN;
  END IF;
  clean_email := spark.oauth_clean_email(p_email);
  IF clean_email IS NULL OR position('@' IN clean_email) <= 1 THEN
    RAISE EXCEPTION 'Invalid OAuth email' USING ERRCODE = '22023';
  END IF;
  clean_name := left(btrim(regexp_replace(coalesce(p_display_name, ''), '[[:cntrl:]]', '', 'g')), 500);
  IF clean_name = '' THEN clean_name := left(split_part(clean_email, '@', 1), 500); END IF;
  clean_avatar := CASE WHEN p_avatar_url ~ '^https://[^[:space:][:cntrl:]]+$' AND char_length(p_avatar_url) <= 2048 THEN p_avatar_url END;
  PERFORM spark.oauth_lock(p_provider, p_issuer, p_subject, clean_email);

  IF EXISTS (SELECT 1 FROM spark.auth_identities i WHERE i.provider = p_provider AND i.issuer = p_issuer AND i.provider_subject = p_subject) THEN
    RETURN QUERY SELECT 'identity_in_use'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text[], NULL::jsonb, NULL::boolean;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM spark.user_emails e WHERE e.normalized_email = clean_email) THEN
    RETURN QUERY SELECT 'email_in_use'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text[], NULL::jsonb, NULL::boolean;
    RETURN;
  END IF;

  BEGIN
    INSERT INTO spark.users (display_name, avatar_url, locale, timezone, status) VALUES (clean_name, clean_avatar, 'en', 'UTC', 'active') RETURNING id INTO new_user;
    INSERT INTO spark.user_emails (user_id, email, normalized_email, is_primary, verified_at)
      VALUES (new_user, btrim(p_email), clean_email, true, now());
    INSERT INTO spark.auth_identities (user_id, provider, issuer, provider_subject, provider_email, provider_email_verified, last_login_at)
      VALUES (new_user, p_provider, p_issuer, p_subject, clean_email, true, now()) RETURNING id INTO new_identity;
  EXCEPTION WHEN unique_violation THEN
    -- A password sign-up or another provider call won the race for the address or the subject between the check and the insert.
    GET STACKED DIAGNOSTICS failed_constraint = CONSTRAINT_NAME;
    IF failed_constraint NOT LIKE 'user_emails%' AND failed_constraint NOT LIKE 'auth_identities%' THEN RAISE; END IF;
    RETURN QUERY SELECT CASE WHEN failed_constraint LIKE 'user_emails%' THEN 'email_in_use' ELSE 'identity_in_use' END::text,
      NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text[], NULL::jsonb, NULL::boolean;
    RETURN;
  END;
  RETURN QUERY SELECT 'created'::text, p.* FROM spark.oauth_start_session(new_user, new_identity, p_token_hash, p_expires_at, p_user_agent) p;
END $$;
--> statement-breakpoint
-- Links a provider identity to the signed-in user (settings): linked | already_linked | identity_in_use (another
-- user owns it) | provider_already_linked (this user has a different identity of that provider) | no_session |
-- email_unverified (the caller's primary email is not verified, checked under the user lock). Linking is refused for
-- unverified accounts so nobody can pre-link an identity to an address they have not proven. Linking never
-- verifies an email and starts no session.
CREATE FUNCTION spark.auth_oauth_link(p_session_hash bytea, p_provider text, p_issuer text, p_subject text, p_email text, p_email_verified boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE actor uuid; clean_email text; owner_id uuid; primary_verified boolean;
BEGIN
  PERFORM spark.oauth_validate_identity(p_provider, p_issuer, p_subject);
  SELECT l.user_id INTO actor FROM spark.account_live_session(p_session_hash) l;
  IF actor IS NULL THEN RETURN 'no_session'; END IF;
  clean_email := spark.oauth_clean_email(p_email);
  PERFORM spark.oauth_lock(p_provider, p_issuer, p_subject, NULL);
  PERFORM 1 FROM spark.users u WHERE u.id = actor FOR UPDATE;
  SELECT (e.verified_at IS NOT NULL) INTO primary_verified FROM spark.user_emails e WHERE e.user_id = actor AND e.is_primary;
  IF primary_verified IS DISTINCT FROM true THEN RETURN 'email_unverified'; END IF;
  SELECT i.user_id INTO owner_id FROM spark.auth_identities i
    WHERE i.provider = p_provider AND i.issuer = p_issuer AND i.provider_subject = p_subject;
  IF owner_id IS NOT NULL THEN RETURN CASE WHEN owner_id = actor THEN 'already_linked' ELSE 'identity_in_use' END; END IF;
  IF EXISTS (SELECT 1 FROM spark.auth_identities i WHERE i.user_id = actor AND i.provider = p_provider) THEN RETURN 'provider_already_linked'; END IF;
  INSERT INTO spark.auth_identities (user_id, provider, issuer, provider_subject, provider_email, provider_email_verified)
    VALUES (actor, p_provider, p_issuer, p_subject, clean_email, coalesce(p_email_verified, false));
  RETURN 'linked';
END $$;
--> statement-breakpoint
-- Unlinks the caller's identity of one provider: unlinked | not_linked | last_sign_in_method (no password and no
-- other identity would remain) | no_session. The identity row is locked first (the order of sign-in), then the user
-- row, and the last-method rule is checked under the user lock, so concurrent unlinks leave one method. Other sessions that identity started are revoked; the calling session stays signed in.
CREATE FUNCTION spark.auth_oauth_unlink(p_session_hash bytea, p_provider text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE current_session uuid; actor uuid; target uuid;
BEGIN
  IF p_provider IS NULL OR p_provider NOT IN ('google','github','mock') THEN RAISE EXCEPTION 'Invalid OAuth provider' USING ERRCODE = '22023'; END IF;
  SELECT l.session_id, l.user_id INTO current_session, actor FROM spark.account_live_session(p_session_hash) l;
  IF actor IS NULL THEN RETURN 'no_session'; END IF;
  SELECT i.id INTO target FROM spark.auth_identities i WHERE i.user_id = actor AND i.provider = p_provider FOR UPDATE;
  IF target IS NULL THEN RETURN 'not_linked'; END IF;
  PERFORM 1 FROM spark.users u WHERE u.id = actor FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM spark.password_credentials c WHERE c.user_id = actor)
     AND NOT EXISTS (SELECT 1 FROM spark.auth_identities i WHERE i.user_id = actor AND i.id <> target) THEN
    RETURN 'last_sign_in_method';
  END IF;
  UPDATE spark.sessions s SET revoked_at = now() WHERE s.user_id = actor AND s.authenticated_identity_id = target AND s.id <> current_session AND s.revoked_at IS NULL;
  DELETE FROM spark.auth_identities i WHERE i.id = target;
  RETURN 'unlinked';
END $$;
--> statement-breakpoint
-- The caller's linked identities, oldest first. Empty without a live session.
CREATE FUNCTION spark.auth_list_identities(p_session_hash bytea)
RETURNS TABLE(provider text, provider_email text, linked_at timestamptz, last_login_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.provider, i.provider_email, i.linked_at, i.last_login_at
  FROM spark.account_live_session(p_session_hash) l JOIN spark.auth_identities i ON i.user_id = l.user_id
  ORDER BY i.linked_at, i.provider;
$$;
--> statement-breakpoint
-- Whether the caller has a password credential. False without a live session.
CREATE FUNCTION spark.auth_has_password(p_session_hash bytea) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM spark.account_live_session(p_session_hash) l JOIN spark.password_credentials c ON c.user_id = l.user_id);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION spark.oauth_validate_identity(text,text,text), spark.oauth_validate_session(bytea,timestamptz), spark.oauth_clean_email(text),
  spark.oauth_lock(text,text,text,text), spark.oauth_start_session(uuid,uuid,bytea,timestamptz,text),
  spark.auth_oauth_sign_in(text,text,text,text,boolean,text,text,bytea,timestamptz,text),
  spark.auth_oauth_create_account(text,text,text,text,boolean,text,text,bytea,timestamptz,text),
  spark.auth_oauth_link(bytea,text,text,text,text,boolean), spark.auth_oauth_unlink(bytea,text),
  spark.auth_list_identities(bytea), spark.auth_has_password(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION spark.oauth_validate_identity(text,text,text), spark.oauth_validate_session(bytea,timestamptz), spark.oauth_clean_email(text),
  spark.oauth_lock(text,text,text,text), spark.oauth_start_session(uuid,uuid,bytea,timestamptz,text),
  spark.auth_oauth_sign_in(text,text,text,text,boolean,text,text,bytea,timestamptz,text),
  spark.auth_oauth_create_account(text,text,text,text,boolean,text,text,bytea,timestamptz,text),
  spark.auth_oauth_link(bytea,text,text,text,text,boolean), spark.auth_oauth_unlink(bytea,text),
  spark.auth_list_identities(bytea), spark.auth_has_password(bytea) FROM spark_app, spark_auth, spark_worker;
GRANT EXECUTE ON FUNCTION spark.auth_oauth_sign_in(text,text,text,text,boolean,text,text,bytea,timestamptz,text),
  spark.auth_oauth_create_account(text,text,text,text,boolean,text,text,bytea,timestamptz,text),
  spark.auth_oauth_link(bytea,text,text,text,text,boolean), spark.auth_oauth_unlink(bytea,text),
  spark.auth_list_identities(bytea), spark.auth_has_password(bytea) TO spark_auth;
